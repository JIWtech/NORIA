'use strict';
// Testes do CLI do simulador sem .env (modo --sem-atualizar com cópia configurável via ambiente).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { TABELAS_COPIA_PADRAO } = require('../lib/fonte_dados.cjs');
const { resolverArquivoEnv } = require('../simular_tenant.cjs');
const TENANTS = require('../tenants.cjs');

const SIMULAR_TENANT = path.join(__dirname, '..', 'simular_tenant.cjs');
const SLUG_TESTE = Object.keys(TENANTS)[0];
const TENANT_ID = '11111111-2222-4333-8444-555555555555';

function criarDirTemporario(t, prefixo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefixo));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function gravarCopiaMinima(dir, slug) {
  const tabelas = Object.fromEntries(Object.keys(TABELAS_COPIA_PADRAO).map((nome) => [nome, []]));
  tabelas.tenant_settings = [{
    tenant_id: TENANT_ID,
    timezone: 'America/Sao_Paulo',
    business_hours: {},
    settings: { system_prompt: 'prompt de teste' },
  }];
  tabelas.channels = [{
    tenant_id: TENANT_ID,
    type: 'whatsapp',
    status: 'active',
    external_id: 'inst-teste',
    config: { instance_name: 'inst-teste' },
  }];
  const copia = {
    contrato: 'noria_simulador_copia_v1',
    slug,
    tenant_id: TENANT_ID,
    tenant: { id: TENANT_ID, slug, status: 'active', name: 'Tenant Teste' },
    atualizado_em: '2026-12-11T12:00:00.000Z',
    tabelas,
  };
  const pasta = path.join(dir, slug);
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, 'copia.json'), JSON.stringify(copia, null, 2));
}

function criarCenariosVazio(dir) {
  const arquivo = path.join(dir, 'cenarios.json');
  fs.writeFileSync(arquivo, '{}');
  return arquivo;
}

// Monta um ambiente sem variáveis residuais do simulador ou segredos do processo atual.
function envLimpo(extras = {}) {
  const env = { ...process.env };
  delete env.GEMINI_API_KEY;
  delete env.SUPABASE_URL;
  delete env.SUPABASE_SERVICE_ROLE_KEY;
  delete env.NORIA_SIMULADOR_DIR;
  delete env.NORIA_SIMULADOR_RAIZ;
  delete env.SIM_SECO;
  return { ...env, ...extras };
}

function executarCli(args, { cwd, env }) {
  return spawnSync(process.execPath, [SIMULAR_TENANT, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 15000,
  });
}

test('resolverArquivoEnv usa NORIA_SIMULADOR_RAIZ quando definida e raiz padrão caso contrário', () => {
  assert.equal(
    resolverArquivoEnv({ env: { NORIA_SIMULADOR_RAIZ: '/tmp/sem-env' }, raizPadrao: '/repo' }),
    path.join('/tmp/sem-env', '.env'),
  );
  assert.equal(
    resolverArquivoEnv({ env: {}, raizPadrao: '/repo' }),
    path.join('/repo', '.env'),
  );
  assert.equal(
    resolverArquivoEnv({ env: { NORIA_SIMULADOR_RAIZ: '   ' }, raizPadrao: '/repo' }),
    path.join('/repo', '.env'),
  );
});

test('CLI com --sem-atualizar sem .env usa GEMINI_API_KEY do ambiente e cópia de NORIA_SIMULADOR_DIR', (t) => {
  const raizSemEnv = criarDirTemporario(t, 'noria-sim-sem-env-');
  const dirCopia = criarDirTemporario(t, 'noria-sim-copia-cli-');
  gravarCopiaMinima(dirCopia, SLUG_TESTE);
  const arquivoCenarios = criarCenariosVazio(raizSemEnv);
  const chaveTeste = 'chave-gemini-ambiente-nao-vazar';

  const resultado = executarCli(
    ['--tenant', SLUG_TESTE, '--sem-atualizar', '--cenarios', arquivoCenarios],
    {
      cwd: raizSemEnv,
      env: envLimpo({
        SIM_SECO: '1',
        NORIA_SIMULADOR_DIR: dirCopia,
        NORIA_SIMULADOR_RAIZ: raizSemEnv,
        GEMINI_API_KEY: chaveTeste,
      }),
    },
  );

  assert.equal(resultado.status, 0, 'stderr: ' + resultado.stderr);
  assert.match(resultado.stdout, new RegExp('Simulação ' + SLUG_TESTE));
  assert.match(resultado.stdout, /MODO SECO, sem Gemini/);
  assert.equal(resultado.stdout.includes(chaveTeste), false);
  assert.equal(resultado.stderr.includes(chaveTeste), false);
});

test('CLI com --sem-atualizar sem .env e sem GEMINI_API_KEY falha com erro claro', (t) => {
  const raizSemEnv = criarDirTemporario(t, 'noria-sim-sem-env-');
  const dirCopia = criarDirTemporario(t, 'noria-sim-copia-cli-');
  gravarCopiaMinima(dirCopia, SLUG_TESTE);
  const arquivoCenarios = criarCenariosVazio(raizSemEnv);

  const resultado = executarCli(
    ['--tenant', SLUG_TESTE, '--sem-atualizar', '--cenarios', arquivoCenarios],
    {
      cwd: raizSemEnv,
      env: envLimpo({
        SIM_SECO: '1',
        NORIA_SIMULADOR_DIR: dirCopia,
        NORIA_SIMULADOR_RAIZ: raizSemEnv,
      }),
    },
  );

  assert.equal(resultado.status, 1);
  assert.match(resultado.stderr, /GEMINI_API_KEY ausente no \.env e no ambiente/);
});

test('CLI sem --sem-atualizar e sem .env falha exigindo credenciais do Supabase', (t) => {
  const raizSemEnv = criarDirTemporario(t, 'noria-sim-sem-env-');
  const dirCopia = criarDirTemporario(t, 'noria-sim-copia-cli-');
  const arquivoCenarios = criarCenariosVazio(raizSemEnv);

  const resultado = executarCli(
    ['--tenant', SLUG_TESTE, '--cenarios', arquivoCenarios],
    {
      cwd: raizSemEnv,
      env: envLimpo({
        SIM_SECO: '1',
        NORIA_SIMULADOR_DIR: dirCopia,
        NORIA_SIMULADOR_RAIZ: raizSemEnv,
        GEMINI_API_KEY: 'chave-teste',
      }),
    },
  );

  assert.equal(resultado.status, 1);
  assert.match(resultado.stderr, /SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente no \.env/);
});

test('CLI com --sem-atualizar sem cópia em NORIA_SIMULADOR_DIR falha com SIM_COPIA_AUSENTE', (t) => {
  const raizSemEnv = criarDirTemporario(t, 'noria-sim-sem-env-');
  const dirCopiaVazio = criarDirTemporario(t, 'noria-sim-copia-vazia-');
  const arquivoCenarios = criarCenariosVazio(raizSemEnv);

  const resultado = executarCli(
    ['--tenant', SLUG_TESTE, '--sem-atualizar', '--cenarios', arquivoCenarios],
    {
      cwd: raizSemEnv,
      env: envLimpo({
        SIM_SECO: '1',
        NORIA_SIMULADOR_DIR: dirCopiaVazio,
        NORIA_SIMULADOR_RAIZ: raizSemEnv,
        GEMINI_API_KEY: 'chave-teste',
      }),
    },
  );

  assert.equal(resultado.status, 1);
  assert.match(resultado.stderr, new RegExp('SIM_COPIA_AUSENTE:' + SLUG_TESTE));
});
