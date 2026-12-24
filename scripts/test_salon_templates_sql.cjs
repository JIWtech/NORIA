// Textos de recibo e confirmação do I&C Salon: o recibo não repete o aviso de menores, a confirmação traz o aviso leve,
// as frases terminam com pontuação e o rollback restaura os textos anteriores.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const dir = path.join(__dirname, '../clients/ic_saloon');
const apply = fs.readFileSync(path.join(dir, '22_textos_recibo_confirmacao.sql'), 'utf8');
const rollback = fs.readFileSync(path.join(dir, '22_textos_recibo_confirmacao_rollback.sql'), 'utf8');
const TENANT = '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
// Textos de produção em 13/11/2026.
const OLD = {
  received_template: 'Prontinho, anotei aqui! {servicos} para {data}, às {hora} ✨\nAgora é só aguardar: a equipe confirma o horário com você por aqui, combinado?\nUm lembrete importante: menores de idade só são atendidos acompanhados do pai ou da mãe',
  confirmation_template: 'Oba, seu horário está confirmado! {servicos} para {data}, às {hora} 💜\nVamos te esperar com muito carinho!\nLembrando que menores de idade só são atendidos acompanhados do pai ou da mãe',
  updated_template: 'Pedido atualizado para {servicos}, {data}, às {hora}. A equipe ainda vai confirmar o horário por aqui.',
  review_handoff_template: 'Vou pedir para a equipe conferir esse ponto com você por aqui, tá bem?',
};

test('recibo sem o aviso de menores, confirmação com aviso leve, pontuação final e rollback', async () => {
  const pg = new PGlite();
  await pg.exec(`create table public.tenants (id uuid primary key, slug text);
    create table public.tenant_settings (tenant_id uuid primary key, settings jsonb, updated_at timestamptz);
    insert into public.tenants values ('${TENANT}', 'ic_salon');`);
  await pg.query('insert into public.tenant_settings values ($1, $2, now())', [TENANT, JSON.stringify({ appointment_request: { ...OLD, mode: 'operator_confirmation' }, business_hours: { schedule: { segunda: { closed: true } } } })]);
  await pg.exec(apply);
  const after = (await pg.query('select settings from public.tenant_settings')).rows[0].settings.appointment_request;
  assert.doesNotMatch(after.received_template, /menores/);
  assert.match(after.confirmation_template, /menor de idade/);
  for (const key of ['received_template', 'confirmation_template']) assert.match(after[key].trim(), /[.?!]$/, key);
  assert.match(after.received_template, /\{servicos\}.*\{data\}.*\{hora\}/);
  assert.equal(after.mode, 'operator_confirmation');
  const hoursAfter = (await pg.query('select settings from public.tenant_settings')).rows[0].settings.business_hours;
  assert.ok(hoursAfter.holidays.includes('11-20') && hoursAfter.schedule.segunda.closed === true);
  assert.doesNotMatch(after.review_handoff_template, /esse ponto/);
  assert.match(after.closed_day_template, /não abre/);
  assert.match(after.no_pending_request_template, /Não encontrei pedido pendente/);
  assert.equal(after.updated_template, OLD.updated_template);
  // Rodar de novo não sobrescreve a cópia guardada.
  await pg.exec(apply);
  assert.equal((await pg.query('select settings from public.tenant_settings')).rows[0].settings.appointment_request.templates_backup_v1.received_template, OLD.received_template);
  await pg.exec(rollback);
  const back = (await pg.query('select settings from public.tenant_settings')).rows[0].settings.appointment_request;
  assert.equal(back.received_template, OLD.received_template);
  assert.equal(back.confirmation_template, OLD.confirmation_template);
  assert.equal(back.review_handoff_template, OLD.review_handoff_template);
  assert.equal(back.templates_backup_v1, undefined);
  assert.equal(back.closed_day_template, undefined);
  assert.equal(back.no_pending_request_template, undefined);
  const hoursBack = (await pg.query('select settings from public.tenant_settings')).rows[0].settings.business_hours;
  assert.equal(hoursBack.holidays, undefined);
  assert.equal(hoursBack.schedule.segunda.closed, true);
});

// Propostas de 24/12/2026 (04 do Rharo e 31 do I&C Salon), sobre os valores de produção daquele dia.
const RHARO = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const day = (start, end) => ({ start, end });
const week = (weekday, saturday) => ({ terca: weekday, quarta: weekday, quinta: weekday, sexta: weekday, sabado: saturday,
  domingo: { closed: true }, segunda: { closed: true } });
const SALON_HOURS = { holidays: ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'],
  schedule: week(day('09:00', '18:00'), day('09:00', '18:00')), holidays_added_by: '22_textos_recibo_confirmacao' };
const RHARO_HOURS = { holidays: [], schedule: week(day('09:00', '19:00'), day('08:00', '15:00')) };
const OLD_CLOSED = 'Nesse dia o salão não abre. Qual outro dia fica bom para você?';
const NEW_CLOSED = 'Nesse dia ou horário o salão não atende. Qual outro dia ou horário fica bom para você?';

for (const { slug, id, folder, name, changesHours } of [
  { slug: 'rharo', id: RHARO, folder: 'rharo', name: '04_proposta_horario_e_texto_fechado', changesHours: true },
  { slug: 'ic_salon', id: TENANT, folder: 'ic_saloon', name: '31_proposta_texto_fora_do_horario', changesHours: false },
]) {
  test(`${slug}: ${name} aplica, trava se o estado mudou, não toca o outro tenant e volta`, async () => {
    const read = suffix => fs.readFileSync(path.join(__dirname, '../clients', folder, name + suffix + '.sql'), 'utf8');
    const pg = new PGlite();
    await pg.exec(`create table public.tenants (id uuid primary key, slug text);
      create table public.tenant_settings (tenant_id uuid primary key, business_hours jsonb, settings jsonb, updated_at timestamptz);
      insert into public.tenants values ('${TENANT}', 'ic_salon'), ('${RHARO}', 'rharo');`);
    for (const [tenantId, hours] of [[TENANT, SALON_HOURS], [RHARO, RHARO_HOURS]]) {
      await pg.query('insert into public.tenant_settings values ($1, $2, $3, null)', [tenantId, JSON.stringify(SALON_HOURS),
        JSON.stringify({ business_hours: hours, appointment_request: { mode: 'operator_confirmation', closed_day_template: OLD_CLOSED } })]);
    }
    const rows = async () => Object.fromEntries((await pg.query(`select tenant_id, business_hours, settings,
      md5(business_hours::text) as hours_md5 from public.tenant_settings`)).rows.map(row => [row.tenant_id, row]));
    const before = await rows();
    const other = id === RHARO ? TENANT : RHARO;
    assert.equal(before[id].hours_md5, '682524bd1b466c0e82d2395519418f0c', 'mesmo valor da produção');

    await pg.exec(read(''));
    await pg.exec(read(''));
    const after = await rows();
    assert.deepEqual(after[id].settings.appointment_request, { mode: 'operator_confirmation', closed_day_template: NEW_CLOSED });
    assert.deepEqual(after[id].business_hours, changesHours ? RHARO_HOURS : SALON_HOURS);
    assert.deepEqual(after[id].settings.business_hours, before[id].settings.business_hours);
    assert.deepEqual(after[other], before[other]);

    await pg.exec(read('_rollback'));
    assert.deepEqual(await rows(), before);

    const edited = JSON.stringify('Texto editado pela equipe.');
    await pg.query(`update public.tenant_settings set settings = jsonb_set(settings, '{appointment_request,closed_day_template}', $2::jsonb) where tenant_id = $1`, [id, edited]);
    const changed = await rows();
    await assert.rejects(pg.exec(read('')), /PRECONDITION_FAILED/);
    await pg.exec('rollback');
    await assert.rejects(pg.exec(read('_rollback')), /ROLLBACK_STATE_CHANGED/);
    await pg.exec('rollback');
    assert.deepEqual(await rows(), changed);
  });
}
