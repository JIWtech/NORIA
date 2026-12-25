'use strict';
// Núcleo do simulador por tenant (docs/operations/plano_simulador_por_tenant.md, etapa 1).
// Nenhum teste chama o Gemini de verdade: o fetch é falso.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  lerChaveGemini, criarOrcamento, criarClienteGemini, adquirirTrava, lerArgumentos, SimulacaoInterrompida,
} = require('../lib/nucleo.cjs');
const { carregarCopia } = require('../lib/fonte_dados.cjs');
const { aplicarReviewModel, aplicarAjustes, aplicarConfiguracao, lerPromptCandidato } = require('../simular_tenant.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'noria-sim-test-'));
const URL_GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';
const respostaOk = (usage = { promptTokenCount: 100, candidatesTokenCount: 20, thoughtsTokenCount: 5 }) =>
  ({ status: 200, ok: true, text: async () => JSON.stringify({ candidates: [], usageMetadata: usage }) });

test('lê a chave do .env sem aspas e falha sem ela', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '.env'), 'OUTRA=1\nGEMINI_API_KEY="chave-de-teste"\n');
  assert.equal(lerChaveGemini({ arquivoEnv: path.join(dir, '.env') }), 'chave-de-teste');
  fs.writeFileSync(path.join(dir, '.env'), 'OUTRA=1\n');
  assert.throws(() => lerChaveGemini({ arquivoEnv: path.join(dir, '.env') }), /GEMINI_API_KEY ausente/);
});

test('lerChaveGemini sem .env usa GEMINI_API_KEY do ambiente', () => {
  const dir = tmp();
  assert.equal(lerChaveGemini({ arquivoEnv: path.join(dir, '.env'), env: { GEMINI_API_KEY: 'k' } }), 'k');
});

test('lerChaveGemini com .env ignora o ambiente', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, '.env'), 'GEMINI_API_KEY=a\n');
  assert.equal(lerChaveGemini({ arquivoEnv: path.join(dir, '.env'), env: { GEMINI_API_KEY: 'b' } }), 'a');
});

test('lerChaveGemini sem .env e sem ambiente lança sem expor valor', () => {
  const dir = tmp();
  assert.throws(
    () => lerChaveGemini({ arquivoEnv: path.join(dir, '.env'), env: {} }),
    { message: 'GEMINI_API_KEY ausente no .env e no ambiente' },
  );
});

test('orçamento usa os tetos padrão e só sobe por variável explícita', () => {
  const padrao = criarOrcamento({ env: {} });
  assert.deepEqual(padrao.tetos, { chamadas: 5, mensagens: 15, tokens: 80000 });
  const pedido = criarOrcamento({ env: { SIM_MAX_CHAMADAS: '9', SIM_MAX_MENSAGENS: '20', SIM_MAX_TOKENS: '100000' } });
  assert.deepEqual(pedido.tetos, { chamadas: 9, mensagens: 20, tokens: 100000 });
  // Valor inválido não derruba o teto para infinito: volta ao padrão.
  assert.deepEqual(criarOrcamento({ env: { SIM_MAX_CHAMADAS: 'abc', SIM_MAX_TOKENS: '-3' } }).tetos, { chamadas: 5, mensagens: 15, tokens: 80000 });
});

test('orçamento soma uso por modelo e decide se um turno cabe', () => {
  const orcamento = criarOrcamento({ env: {} });
  orcamento.registrarUso('m1', { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 50 });
  orcamento.registrarUso('m1', { promptTokenCount: 10 });
  orcamento.registrarUso('m2', {});
  assert.equal(orcamento.chamadas(), 3);
  assert.equal(orcamento.tokens(), 1160);
  assert.deepEqual(orcamento.porModelo().m1, { chamadas: 2, entrada: 1010, saida: 150 });
  assert.equal(orcamento.cabeTurno({ minimoChamadas: 3 }), false, 'restam 2 chamadas');
  assert.equal(criarOrcamento({ env: {} }).cabeTurno({ minimoChamadas: 3 }), true);
  const mensagens = criarOrcamento({ env: { SIM_MAX_MENSAGENS: '1' } });
  mensagens.registrarTurno();
  assert.equal(mensagens.cabeTurno({ minimoChamadas: 1 }), false, 'teto de mensagens');
});

test('cliente do Gemini manda a chave no cabeçalho, registra o uso e respeita o teto', async () => {
  const chamadas = [];
  const orcamento = criarOrcamento({ env: { SIM_MAX_CHAMADAS: '2' } });
  const http = criarClienteGemini({ chave: 'segredo-x', orcamento, env: {}, fetchImpl: async (url, opcoes) => { chamadas.push({ url, opcoes }); return respostaOk(); } });
  await http('POST', URL_GEMINI, { 'content-type': 'application/json' }, { contents: [] });
  assert.equal(chamadas[0].opcoes.headers['x-goog-api-key'], 'segredo-x');
  assert.equal(orcamento.porModelo()['gemini-3.5-flash-lite'].chamadas, 1);
  await http('POST', URL_GEMINI, {}, {});
  await assert.rejects(http('POST', URL_GEMINI, {}, {}), /SIM_TETO_DE_CHAMADAS_ATINGIDO:2/);
  assert.equal(chamadas.length, 2, 'a terceira chamada não sai');
});

test('cliente do Gemini recusa outro host e não chama nada no modo seco', async () => {
  let saiu = false;
  const orcamento = criarOrcamento({ env: {} });
  const http = criarClienteGemini({ chave: 'k', orcamento, env: {}, fetchImpl: async () => { saiu = true; return respostaOk(); } });
  await assert.rejects(http('POST', 'https://exemplo.com/v1beta/models/x:generateContent', {}, {}), /SIM_HOST_NAO_PERMITIDO/);
  await assert.rejects(http('POST', 'https://generativelanguage.googleapis.com/v1beta/files', {}, {}), /SIM_HOST_NAO_PERMITIDO/);
  const seco = criarClienteGemini({ chave: 'k', orcamento, env: { SIM_SECO: '1' }, fetchImpl: async () => { saiu = true; return respostaOk(); } });
  await assert.rejects(seco('POST', URL_GEMINI, {}, {}), /SIM_SECO_SEM_GEMINI/);
  assert.equal(saiu, false);
});

test('429 interrompe a simulação com erro próprio e sem vazar a chave', async () => {
  const orcamento = criarOrcamento({ env: {} });
  const http = criarClienteGemini({ chave: 'segredo-y', orcamento, env: {},
    fetchImpl: async () => ({ status: 429, ok: false, text: async () => 'quota segredo-y' }) });
  const erro = await http('POST', URL_GEMINI, {}, {}).catch((e) => e);
  assert.ok(erro instanceof SimulacaoInterrompida);
  assert.equal(erro.code, 'SIM_GEMINI_429');
  assert.doesNotMatch(String(erro.message) + String(erro.stack), /segredo-y/);
  // Erro comum do Gemini também não leva a chave na mensagem.
  const http500 = criarClienteGemini({ chave: 'segredo-z', orcamento, env: {},
    fetchImpl: async () => ({ status: 500, ok: false, text: async () => 'falhou com segredo-z' }) });
  const erro500 = await http500('POST', URL_GEMINI, {}, {}).catch((e) => e);
  assert.match(erro500.message, /GEMINI_HTTP_500/);
  assert.doesNotMatch(erro500.message, /segredo-z/);
});

test('depois do 429 nenhuma chamada sai, mesmo que o motor engula o erro e tente de novo', async () => {
  let pedidos = 0;
  const orcamento = criarOrcamento({ env: {} });
  const http = criarClienteGemini({ chave: 'k', orcamento, env: {},
    fetchImpl: async () => { pedidos += 1; return { status: 429, ok: false, text: async () => '' }; } });
  await http('POST', URL_GEMINI, {}, {}).catch(() => {});
  const segunda = await http('POST', URL_GEMINI, {}, {}).catch((e) => e);
  assert.ok(segunda instanceof SimulacaoInterrompida);
  assert.equal(pedidos, 1, 'a segunda tentativa não chega ao Gemini');
  assert.equal(http.interrompida(), true);
});

test('trava impede duas simulações ao mesmo tempo e libera ao terminar', () => {
  const dir = tmp();
  const liberar = adquirirTrava({ dir });
  assert.throws(() => adquirirTrava({ dir }), /SIM_OUTRA_SIMULACAO_EM_ANDAMENTO/);
  liberar();
  const deNovo = adquirirTrava({ dir });
  deNovo();
});

test('trava abandonada por processo que já terminou é descartada', () => {
  const dir = tmp();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'simulacao.trava'), JSON.stringify({ pid: 999999999, inicio: '2026-11-28T00:00:00Z' }));
  const liberar = adquirirTrava({ dir });
  liberar();
});

test('lê os argumentos do comando', () => {
  const semAjustes = { reviewModel: null, modelo: null, raciocinio: null, raciocinioRevisor: null, configuracao: null };
  assert.deepEqual(lerArgumentos(['--tenant', 'noria', 'oi', 'preco']),
    { tenant: 'noria', cenariosArquivo: null, nomes: ['oi', 'preco'], semAtualizar: false, salvar: false, prompt: null, ...semAjustes });
  assert.deepEqual(lerArgumentos(['--tenant=ic_salon', '--cenarios', 'c.json', '--sem-atualizar', '--salvar', '--prompt', 'p.txt']),
    { tenant: 'ic_salon', cenariosArquivo: 'c.json', nomes: [], semAtualizar: true, salvar: true, prompt: 'p.txt', ...semAjustes });
  assert.throws(() => lerArgumentos(['oi']), /SIM_TENANT_OBRIGATORIO/);
  assert.throws(() => lerArgumentos(['--tenant', 'NORIA;rm']), /SIM_TENANT_INVALIDO/);
});

test('lê e valida --review-model nas duas formas, ausência e erros', () => {
  assert.equal(lerArgumentos(['--tenant', 'ic_salon']).reviewModel, null);
  assert.equal(lerArgumentos(['--tenant', 'ic_salon', '--review-model', 'gemini-3.6-flash']).reviewModel, 'gemini-3.6-flash');
  assert.equal(lerArgumentos(['--tenant', 'ic_salon', '--review-model=gemini-flash-latest']).reviewModel, 'gemini-flash-latest');
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--review-model']), /SIM_REVIEW_MODEL_INVALIDO/);
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--review-model=']), /SIM_REVIEW_MODEL_INVALIDO/);
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--review-model', '--salvar']), /SIM_REVIEW_MODEL_INVALIDO/);
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--review-model', 'Gemini-3.6']), /SIM_REVIEW_MODEL_INVALIDO/);
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--review-model=gemini_3/flash']), /SIM_REVIEW_MODEL_INVALIDO/);
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--review-model', '.gemini']), /SIM_REVIEW_MODEL_INVALIDO/);
});

test('lê e valida --modelo, --raciocinio e --raciocinio-revisor', () => {
  const lidos = lerArgumentos(['--tenant', 'ic_salon', '--modelo', 'gemini-3.6-flash', '--raciocinio=low', '--raciocinio-revisor', 'medium']);
  assert.equal(lidos.modelo, 'gemini-3.6-flash');
  assert.equal(lidos.raciocinio, 'low');
  assert.equal(lidos.raciocinioRevisor, 'medium');
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--modelo', 'Gemini 3']), /SIM_MODELO_INVALIDO/);
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--raciocinio', 'max']), /SIM_RACIOCINIO_INVALIDO/);
  assert.throws(() => lerArgumentos(['--tenant', 'ic_salon', '--raciocinio-revisor']), /SIM_RACIOCINIO_INVALIDO/);
});

test('aplicarAjustes troca modelo e raciocínio só em memória e avisa no cabeçalho', () => {
  const copia = { tabelas: { tenant_settings: [{ settings: { ai_model: 'gemini-3.5-flash-lite', review_model: 'gemini-3.6-flash' } }] } };
  assert.equal(aplicarAjustes(copia, { reviewModel: null, modelo: null, raciocinio: null, raciocinioRevisor: null }), '');
  const aviso = aplicarAjustes(copia, { reviewModel: null, modelo: 'gemini-3.6-flash', raciocinio: 'low', raciocinioRevisor: 'medium' });
  assert.deepEqual(copia.tabelas.tenant_settings[0].settings, { ai_model: 'gemini-3.6-flash', review_model: 'gemini-3.6-flash',
    ai_thinking_level: 'low', review_thinking_level: 'medium' });
  assert.equal(aviso, ' | REDATOR: gemini-3.6-flash | RACIOCÍNIO DO REDATOR: low | RACIOCÍNIO DO REVISOR: medium');
  assert.throws(() => aplicarAjustes({ tabelas: {} }, { modelo: 'gemini-3.6-flash' }), /SIM_COPIA_SEM_SETTINGS/);
});

test('lê --configuracao nas duas formas e recusa a opção sem arquivo', () => {
  assert.equal(lerArgumentos(['--tenant', 'clinica_nubia_oficial', '--configuracao', 'p.json']).configuracao, 'p.json');
  assert.equal(lerArgumentos(['--tenant', 'clinica_nubia_oficial', '--configuracao=p.json', 'preco']).configuracao, 'p.json');
  assert.deepEqual(lerArgumentos(['--tenant', 'clinica_nubia_oficial', '--configuracao', 'p.json', 'preco']).nomes, ['preco']);
  assert.throws(() => lerArgumentos(['--tenant', 'clinica_nubia_oficial', '--configuracao']), /SIM_CONFIGURACAO_SEM_ARQUIVO/);
  assert.throws(() => lerArgumentos(['--tenant', 'clinica_nubia_oficial', '--configuracao', '--salvar']), /SIM_CONFIGURACAO_SEM_ARQUIVO/);
});

test('aplicarConfiguracao mescla a configuração candidata (JSON Merge Patch) só em memória e avisa no cabeçalho', () => {
  const dir = tmp();
  const arquivo = path.join(dir, 'proposta.json');
  const copia = () => ({ tabelas: { tenant_settings: [{ settings: { ai_model: 'm', business_facts: { name: 'NB', fees: { a: 1 }, policies: ['x'] } } }] } });
  fs.writeFileSync(arquivo, JSON.stringify({ business_facts: { price_overview: { service_ids: ['a', 'b'] }, fees: null, policies: ['y'] } }));

  const alvo = copia();
  assert.equal(aplicarConfiguracao(alvo, null), '');
  assert.deepEqual(alvo, copia());
  assert.equal(aplicarConfiguracao(alvo, arquivo), ' | CONFIGURAÇÃO CANDIDATA: proposta.json');
  // Objetos mesclam por chave, null remove a chave e listas são trocadas inteiras (RFC 7386).
  assert.deepEqual(alvo.tabelas.tenant_settings[0].settings,
    { ai_model: 'm', business_facts: { name: 'NB', price_overview: { service_ids: ['a', 'b'] }, policies: ['y'] } });

  for (const invalido of ['[1]', '"texto"', '{"business_facts": ']) {
    fs.writeFileSync(arquivo, invalido);
    assert.throws(() => aplicarConfiguracao(copia(), arquivo), /SIM_CONFIGURACAO_INVALIDA/);
  }
  fs.writeFileSync(arquivo, '{}');
  assert.throws(() => aplicarConfiguracao({ tabelas: {} }, arquivo), /SIM_COPIA_SEM_SETTINGS/);
});

test('--prompt aceita a proposta SQL e usa só o texto entre os marcadores $prompt$', () => {
  const dir = tmp();
  const sql = path.join(dir, 'proposta.sql');
  fs.writeFileSync(sql, "select 1;\n'system_prompt', $prompt$Linha 1\r\nLinha 2$prompt$,\n");
  assert.equal(lerPromptCandidato(sql), 'Linha 1\nLinha 2');
  const txt = path.join(dir, 'prompt.txt');
  fs.writeFileSync(txt, '  Texto simples\r\n');
  assert.equal(lerPromptCandidato(txt), 'Texto simples');
  fs.writeFileSync(sql, "'system_prompt', $prompt$sem fim");
  assert.throws(() => lerPromptCandidato(sql), /SIM_PROMPT_SQL_INVALIDO/);
  // Caso real (24/12): SQL sem marcador nem v_pairs virava o prompt inteiro, e o teste no Gemini saía inválido sem aviso.
  fs.writeFileSync(sql, "update tenant_settings set settings = replace('antigo', 'novo');");
  assert.throws(() => lerPromptCandidato(sql, 'antigo'), /SIM_PROMPT_SQL_INVALIDO/);
});

test('--prompt aceita a migração com v_pairs e aplica os pares ao prompt atual, como o banco', () => {
  const dir = tmp();
  const sql = path.join(dir, 'migracao.sql');
  fs.writeFileSync(sql, [
    'declare', '  v_pairs text[][] := array[',
    "    ['colete', 'colete também'],",
    "    ['- regra final.',", "     '- regra final (com exceção).']", '  ];', 'begin'].join('\r\n'));
  const atual = 'Só depois, colete nesta ordem.\n- regra final.';
  assert.equal(lerPromptCandidato(sql, atual), 'Só depois, colete também nesta ordem.\n- regra final (com exceção).');
  // Trecho ausente ou repetido: o banco recusa (DRIFT), o simulador também.
  assert.throws(() => lerPromptCandidato(sql, 'sem o trecho'), /SIM_PROMPT_PAR_NAO_UNICO/);
  assert.throws(() => lerPromptCandidato(sql, 'colete e colete'), /SIM_PROMPT_PAR_NAO_UNICO/);
  // Migração com v_pairs exige o prompt atual da cópia.
  assert.throws(() => lerPromptCandidato(sql), /SIM_PROMPT_PAR_SEM_BASE/);
});

test('aplicarReviewModel troca settings.review_model só em memória, sem alterar a cópia em disco', () => {
  const dir = tmp();
  const pasta = path.join(dir, 'ic_salon');
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, 'copia.json'), JSON.stringify({
    contrato: 'noria_simulador_copia_v1',
    slug: 'ic_salon',
    atualizado_em: '2026-12-03T12:00:00.000Z',
    tabelas: { tenant_settings: [{ settings: { review_model: 'gemini-flash-latest' } }] },
  }, null, 2));

  const copia = carregarCopia({ slug: 'ic_salon', dir });
  assert.equal(aplicarReviewModel(copia, null), '');
  assert.equal(copia.tabelas.tenant_settings[0].settings.review_model, 'gemini-flash-latest');

  assert.equal(aplicarReviewModel(copia, 'gemini-3.6-flash'), ' | REVISOR: gemini-3.6-flash');
  assert.equal(copia.tabelas.tenant_settings[0].settings.review_model, 'gemini-3.6-flash');

  const copiaEmDisco = carregarCopia({ slug: 'ic_salon', dir });
  assert.equal(copiaEmDisco.tabelas.tenant_settings[0].settings.review_model, 'gemini-flash-latest');

  assert.throws(() => aplicarReviewModel({ tabelas: {} }, 'gemini-3.6-flash'), /SIM_COPIA_SEM_SETTINGS/);
});

test('respeita options.timeout (limitado ao teto do núcleo) e falha com mensagem de timeout do n8n/axios', async () => {
  const orcamento = criarOrcamento({ env: {} });
  const lento = (_url, opcoes) => new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(respostaOk()), 500);
    opcoes.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); }, { once: true });
  });

  // Com timeout explícito menor que o teto: aborta no prazo pedido.
  const cliente = criarClienteGemini({ chave: 'k', orcamento, env: {}, timeoutMs: 90000, fetchImpl: lento });
  const erro = await cliente('POST', URL_GEMINI, {}, {}, { timeout: 30 }).catch((e) => e);
  assert.equal(erro.message, 'timeout of 30ms exceeded');
  assert.equal(erro.code, 'ECONNABORTED');

  // Timeout pedido acima do teto do núcleo fica limitado ao teto (timeoutMs).
  const limitado = criarClienteGemini({ chave: 'k', orcamento, env: {}, timeoutMs: 35, fetchImpl: lento });
  const erroTeto = await limitado('POST', URL_GEMINI, {}, {}, { timeout: 5000 }).catch((e) => e);
  assert.equal(erroTeto.message, 'timeout of 35ms exceeded');
  assert.equal(erroTeto.code, 'ECONNABORTED');

  // Sem options.timeout: usa o teto do núcleo.
  const erroPadrao = await limitado('POST', URL_GEMINI, {}, {}).catch((e) => e);
  assert.equal(erroPadrao.message, 'timeout of 35ms exceeded');
});
