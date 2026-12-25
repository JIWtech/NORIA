'use strict';
// SQL de troca de prompt montado por scripts/prompt_sql.cjs: aplica, repete sem efeito, não toca outro cliente e desfaz no PGlite.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));
const { TROCAS, lerPrompt, md5, sqlAplicar, sqlDesfazer } = require('./prompt_sql.cjs');

// Texto do ar de mentira: o SQL confere o MD5, então o teste troca só o MD5 esperado pelo do texto de exemplo.
const ANTERIOR = 'prompt que estava no ar';
const comAnterior = (sql, slug) => sql.replaceAll(TROCAS[slug].noAr, md5(ANTERIOR));

async function banco() {
  const pg = new PGlite();
  await pg.exec('create table public.tenant_settings (tenant_id uuid primary key, settings jsonb, updated_at timestamptz);');
  for (const [slug, { id, revisao }] of Object.entries(TROCAS)) {
    await pg.query('insert into public.tenant_settings values ($1, $2, null)',
      [id, JSON.stringify({ system_prompt: ANTERIOR, ai_model: slug, ...(revisao ? { prompt_revision: 'anterior' } : {}) })]);
  }
  return pg;
}
const linhas = async pg => Object.fromEntries((await pg.query('select tenant_id, settings from public.tenant_settings')).rows.map(r => [r.tenant_id, r.settings]));

for (const slug of Object.keys(TROCAS)) {
  const { id, revisao } = TROCAS[slug];
  test(`${slug}: aplica uma vez, não toca os outros clientes e desfaz`, async () => {
    const pg = await banco();
    const antes = await linhas(pg);
    await pg.exec(comAnterior(sqlAplicar(slug), slug));
    const depois = await linhas(pg);
    assert.equal(depois[id].system_prompt, lerPrompt(slug));
    assert.equal(depois[id].prompt_revision, revisao ?? undefined);
    assert.equal(depois[id].ai_model, slug);
    for (const outro of Object.values(TROCAS)) if (outro.id !== id) assert.deepEqual(depois[outro.id], antes[outro.id]);
    await pg.exec(comAnterior(sqlAplicar(slug), slug));
    assert.deepEqual(await linhas(pg), depois, 'reaplicar não muda nada');
    await pg.exec(comAnterior(sqlDesfazer(slug), slug));
    assert.deepEqual(await linhas(pg), antes, 'desfazer restaura');
  });

  test(`${slug}: não sobrescreve prompt mudado no painel`, async () => {
    const pg = await banco();
    const mudar = () => pg.query(`update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', '"mudado no painel"') where tenant_id = $1`, [id]);
    await mudar();
    await assert.rejects(pg.exec(comAnterior(sqlAplicar(slug), slug)), /PROMPT_NO_AR_MUDOU/);
    await pg.exec('rollback');
    await assert.rejects(pg.exec(comAnterior(sqlDesfazer(slug), slug)), /PROMPT_DESFAZER_ESTADO_MUDOU/);
  });

  test(`${slug}: prompt na faixa combinada de tamanho`, () => {
    const tamanho = [...lerPrompt(slug)].length;
    assert.ok(tamanho <= 8500, `${tamanho} caracteres`);
  });
}

test('texto alterado no caminho até o banco é recusado', async () => {
  const pg = await banco();
  const sql = comAnterior(sqlAplicar('rharo'), 'rharo').replace('Você é a Celina', 'Voce e a Celina');
  await assert.rejects(pg.exec(sql), /PROMPT_TEXTO_DIVERGENTE/);
});

test('cliente desconhecido é recusado', () => {
  assert.throws(() => sqlAplicar('toString'), /PROMPT_SQL_CLIENTE_DESCONHECIDO/);
});
