'use strict';
// Cópia local do tenant: atualizada com leitura (só GET, filtrada pelo tenant) e usada depois sem acessar produção.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { atualizarCopia, carregarCopia, criarFonteDaCopia, diretorioPadrao, limparCredenciais } = require('../lib/fonte_dados.cjs');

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
