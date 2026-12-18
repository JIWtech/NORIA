'use strict';
// Cópia local do tenant: atualizada com leitura (só GET, filtrada pelo tenant) e usada depois sem acessar produção.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  TABELAS_PERMITIDAS,
  TABELAS_COPIA_PADRAO,
  atualizarCopia,
  atualizarCopiaDoTenant,
  carregarCopia,
  criarFonteDaCopia,
  diretorioPadrao,
  limparCredenciais,
} = require('../lib/fonte_dados.cjs');

const SUPABASE = 'https://projeto.supabase.co';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'noria-sim-copia-'));
const TENANT = '11111111-2222-4333-8444-555555555555';

function produçãoFalsa({ tenants = [{ id: TENANT, slug: 'noria', status: 'active' }], tabelas = {} } = {}) {
  const pedidos = [];
  const fetchImpl = async (url, opcoes = {}) => {
    pedidos.push({ url, method: opcoes.method || 'GET', headers: opcoes.headers || {} });
    const alvo = new URL(url);
    const tabela = alvo.pathname.split('/').pop();
    const corpo = tabela === 'tenants' ? tenants : (tabelas[tabela] || []);
    return { ok: true, status: 200, json: async () => corpo };
  };
  return { fetchImpl, pedidos };
}

test('atualiza a cópia só com GET filtrado pelo tenant e grava fora do repositório', async () => {
  const dir = tmp();
  const { fetchImpl, pedidos } = produçãoFalsa({ tabelas: {
    tenant_settings: [{ tenant_id: TENANT, settings: { system_prompt: 'olá', ai_model: 'm' } }],
    channels: [{ tenant_id: TENANT, type: 'whatsapp', status: 'active', external_id: 'inst', config: { instance_name: 'inst', apikey: 'NAO-COPIAR' } }],
  } });
  const copia = await atualizarCopia({ slug: 'noria', supabaseUrl: SUPABASE, chaveServico: 'srv', dir, fetchImpl,
    tabelas: { tenant_settings: 'tenant_id,settings', channels: 'tenant_id,type,status,external_id,config' }, agora: () => new Date('2026-11-28T12:00:00Z') });
  assert.ok(pedidos.every((p) => p.method === 'GET'));
  assert.ok(pedidos.slice(1).every((p) => new URL(p.url).searchParams.get('tenant_id') === 'eq.' + TENANT), 'toda leitura filtra o tenant');
  assert.equal(new URL(pedidos[0].url).searchParams.get('slug'), 'eq.noria');
  assert.equal(copia.tenant_id, TENANT);
  assert.equal(copia.atualizado_em, '2026-11-28T12:00:00.000Z');
  const gravada = JSON.parse(fs.readFileSync(path.join(dir, 'noria', 'copia.json'), 'utf8'));
  assert.equal(gravada.tabelas.tenant_settings[0].settings.system_prompt, 'olá');
  assert.equal(JSON.stringify(gravada).includes('NAO-COPIAR'), false, 'credencial fica fora da cópia');
  assert.equal(JSON.stringify(gravada).includes('srv'), false, 'a chave de serviço não vai para a cópia');
});

test('recusa tenant ausente, duplicado, inativo ou linha de outro tenant', async () => {
  const dir = tmp();
  const base = { slug: 'noria', supabaseUrl: SUPABASE, chaveServico: 'srv', dir, tabelas: { tenant_settings: 'tenant_id,settings' } };
  await assert.rejects(atualizarCopia({ ...base, fetchImpl: produçãoFalsa({ tenants: [] }).fetchImpl }), /SIM_TENANT_NAO_ENCONTRADO/);
  await assert.rejects(atualizarCopia({ ...base, fetchImpl: produçãoFalsa({ tenants: [{ id: TENANT, slug: 'noria', status: 'active' }, { id: 'x', slug: 'noria', status: 'active' }] }).fetchImpl }), /SIM_TENANT_NAO_ENCONTRADO/);
  await assert.rejects(atualizarCopia({ ...base, fetchImpl: produçãoFalsa({ tenants: [{ id: TENANT, slug: 'noria', status: 'inactive' }] }).fetchImpl }), /SIM_TENANT_INATIVO/);
  await assert.rejects(atualizarCopia({ ...base, fetchImpl: produçãoFalsa({ tabelas: { tenant_settings: [{ tenant_id: 'outro', settings: {} }] } }).fetchImpl }), /SIM_LINHA_DE_OUTRO_TENANT/);
  assert.equal(fs.existsSync(path.join(dir, 'noria', 'copia.json')), false, 'cópia inválida não é gravada');
});

test('só lê as tabelas de configuração permitidas', async () => {
  const dir = tmp();
  await assert.rejects(atualizarCopia({ slug: 'noria', supabaseUrl: SUPABASE, chaveServico: 'srv', dir, fetchImpl: produçãoFalsa().fetchImpl,
    tabelas: { channel_events: '*' } }), /SIM_TABELA_NAO_PERMITIDA:channel_events/);
});

test('carrega a cópia com a idade e serve leituras filtradas dela, sem rede', async () => {
  const dir = tmp();
  const { fetchImpl } = produçãoFalsa({ tabelas: { tenant_service_catalog: [
    { tenant_id: TENANT, id: 's1', active: true }, { tenant_id: TENANT, id: 's2', active: false },
  ] } });
  await atualizarCopia({ slug: 'noria', supabaseUrl: SUPABASE, chaveServico: 'srv', dir, fetchImpl,
    tabelas: { tenant_service_catalog: '*' }, agora: () => new Date('2026-11-28T12:00:00Z') });
  const copia = carregarCopia({ slug: 'noria', dir, agora: () => new Date('2026-11-28T14:30:00Z') });
  assert.equal(copia.idade_minutos, 150);
  const fonte = criarFonteDaCopia(copia);
  assert.equal(fonte.atende('tenant_service_catalog'), true);
  assert.equal(fonte.atende('channel_events'), false);
  const ativos = await fonte.ler('https://simulador.supabase.co/rest/v1/tenant_service_catalog?tenant_id=eq.' + TENANT + '&active=eq.true');
  assert.deepEqual(ativos.map((s) => s.id), ['s1']);
  await assert.rejects(fonte.ler('https://simulador.supabase.co/rest/v1/tenant_service_catalog?tenant_id=eq.outro'), /SIM_LEITURA_DE_OUTRO_TENANT/);
  await assert.rejects(fonte.ler('https://simulador.supabase.co/rest/v1/tenant_service_catalog?active=eq.true'), /SIM_LEITURA_SEM_ESCOPO_DO_TENANT/);
  assert.throws(() => carregarCopia({ slug: 'joyeria', dir }), /SIM_COPIA_AUSENTE/);
});

test('limpa campos com cara de credencial em qualquer nível', () => {
  const limpo = limparCredenciais({ a: 1, apiKey: 'x', nested: { webhook_secret: 'y', ok: 'z', lista: [{ access_token: 'w', nome: 'n' }] }, senha: 's' });
  assert.deepEqual(limpo, { a: 1, nested: { ok: 'z', lista: [{ nome: 'n' }] } });
});

test('não confunde limite de tokens nem nome de variável com credencial', () => {
  const limpo = limparCredenciais({ max_tokens: 10, maxOutputTokens: 20, token_env: 'EVOLUTION_TOKEN', webhook_url: 'https://n8n/x', token: 't', refresh_token: 'r' });
  assert.deepEqual(limpo, { max_tokens: 10, maxOutputTokens: 20, token_env: 'EVOLUTION_TOKEN', webhook_url: 'https://n8n/x' });
});

test('diretorioPadrao usa NORIA_SIMULADOR_DIR', () => {
  assert.equal(diretorioPadrao({ env: { NORIA_SIMULADOR_DIR: '/x' } }), '/x');
  assert.ok(diretorioPadrao({ env: {} }).endsWith('.noria-simulador'));
});

test('TABELAS_COPIA_PADRAO reúne as tabelas dos adaptadores num só lugar e respeita a lista permitida', () => {
  const adaptadores = [
    require('../adaptadores/servicos.cjs'),
    require('../adaptadores/varejo.cjs'),
    require('../adaptadores/salon.cjs'),
  ];
  const esperado = Object.assign({}, ...adaptadores.map((a) => a.TABELAS_DA_COPIA));
  assert.equal(Object.isFrozen(TABELAS_COPIA_PADRAO), true);
  assert.deepEqual(TABELAS_COPIA_PADRAO, esperado);
  assert.equal(TABELAS_COPIA_PADRAO.tenant_settings, '*');
  for (const tabela of Object.keys(TABELAS_COPIA_PADRAO)) {
    assert.equal(TABELAS_PERMITIDAS.has(tabela), true, 'tabela permitida: ' + tabela);
  }
});

test('atualizarCopiaDoTenant busca todas as tabelas dos adaptadores só com GET filtrado pelo tenant', async (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { fetchImpl, pedidos } = produçãoFalsa({
    tabelas: {
      tenant_settings: [{ tenant_id: TENANT, timezone: 'America/Sao_Paulo', settings: { system_prompt: 'olá' } }],
      channels: [{ tenant_id: TENANT, type: 'whatsapp', status: 'active', external_id: 'inst', config: { apikey: 'NAO-COPIAR' } }],
      tenant_service_catalog: [{ tenant_id: TENANT, id: 's1', active: true }],
      product_catalog_items: [{ tenant_id: TENANT, id: 'p1', name: 'Anel' }],
    },
  });

  const copia = await atualizarCopiaDoTenant({
    slug: 'noria',
    supabaseUrl: SUPABASE,
    chaveServico: 'chave-servico-teste',
    dir,
    fetchImpl,
    agora: () => new Date('2026-12-11T15:00:00Z'),
  });

  assert.ok(pedidos.every((p) => p.method === 'GET'));
  const tabelasLidas = pedidos.slice(1).map((p) => new URL(p.url).pathname.split('/').pop());
  assert.deepEqual(tabelasLidas, Object.keys(TABELAS_COPIA_PADRAO));
  assert.ok(pedidos.slice(1).every((p) => new URL(p.url).searchParams.get('tenant_id') === 'eq.' + TENANT));
  assert.equal(copia.slug, 'noria');
  assert.equal(copia.atualizado_em, '2026-12-11T15:00:00.000Z');
  const gravada = JSON.parse(fs.readFileSync(path.join(dir, 'noria', 'copia.json'), 'utf8'));
  assert.deepEqual(Object.keys(gravada.tabelas), Object.keys(TABELAS_COPIA_PADRAO));
  assert.equal(JSON.stringify(gravada).includes('NAO-COPIAR'), false);
  assert.equal(JSON.stringify(gravada).includes('chave-servico-teste'), false);
});

// No vigia, a pasta da cópia é dividida com o investigador (outro usuário): um atalho plantado no lugar do
// arquivo temporário ou da pasta do tenant não pode fazer o vigia gravar num arquivo dele.
test('atualizarCopiaDoTenant não grava através de atalho plantado', { skip: process.platform === 'win32' }, async (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const alvo = path.join(dir, 'arquivo-do-vigia.txt');
  fs.writeFileSync(alvo, 'original');
  fs.mkdirSync(path.join(dir, 'noria'));
  fs.symlinkSync(alvo, path.join(dir, 'noria', 'copia.json.tmp'));
  const { fetchImpl } = produçãoFalsa();

  await atualizarCopiaDoTenant({ slug: 'noria', supabaseUrl: SUPABASE, chaveServico: 'k', dir, fetchImpl });
  assert.equal(fs.readFileSync(alvo, 'utf8'), 'original');
  assert.equal(fs.lstatSync(path.join(dir, 'noria', 'copia.json')).isFile(), true);

  const outra = tmp();
  t.after(() => fs.rmSync(outra, { recursive: true, force: true }));
  fs.symlinkSync(outra, path.join(dir, 'joia'));
  const tenants = [{ id: TENANT, slug: 'joia', status: 'active' }];
  await assert.rejects(
    atualizarCopiaDoTenant({ slug: 'joia', supabaseUrl: SUPABASE, chaveServico: 'k', dir, fetchImpl: produçãoFalsa({ tenants }).fetchImpl }),
    /SIM_PASTA_DA_COPIA_INVALIDA/,
  );
  assert.deepEqual(fs.readdirSync(outra), []);
});

test('atualizarCopiaDoTenant usa NORIA_SIMULADOR_DIR quando dir não é informado', async (t) => {
  const dir = tmp();
  const anterior = process.env.NORIA_SIMULADOR_DIR;
  process.env.NORIA_SIMULADOR_DIR = dir;
  t.after(() => {
    if (anterior === undefined) delete process.env.NORIA_SIMULADOR_DIR;
    else process.env.NORIA_SIMULADOR_DIR = anterior;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const { fetchImpl } = produçãoFalsa();
  await atualizarCopiaDoTenant({
    slug: 'noria',
    supabaseUrl: SUPABASE,
    chaveServico: 'srv',
    fetchImpl,
    agora: () => new Date('2026-12-11T15:00:00Z'),
  });

  assert.equal(fs.existsSync(path.join(dir, 'noria', 'copia.json')), true);
});

test('atualizarCopiaDoTenant rejeita slug ou credenciais ausentes sem expor segredos', async (t) => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { fetchImpl } = produçãoFalsa();

  await assert.rejects(
    atualizarCopiaDoTenant({ slug: '', supabaseUrl: SUPABASE, chaveServico: 'srv', dir, fetchImpl }),
    /SIM_SLUG_AUSENTE/,
  );

  await assert.rejects(
    atualizarCopiaDoTenant({ slug: 'noria', supabaseUrl: '', chaveServico: 'SEGREDO_NAO_EXPOR', dir, fetchImpl }),
    (erro) => {
      assert.match(erro.message, /SIM_CREDENCIAIS_SUPABASE_AUSENTES/);
      assert.equal(erro.message.includes('SEGREDO_NAO_EXPOR'), false);
      return true;
    },
  );

  await assert.rejects(
    atualizarCopiaDoTenant({ slug: 'noria', supabaseUrl: SUPABASE, chaveServico: '', dir, fetchImpl }),
    /SIM_CREDENCIAIS_SUPABASE_AUSENTES/,
  );
});
