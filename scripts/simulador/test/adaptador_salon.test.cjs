'use strict';
// Testes do adaptador compartilhado Salon/Rharo no simulador, sem rede nem Gemini.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TENANTS = require('../tenants.cjs');
const adaptadorSalon = require('../adaptadores/salon.cjs');
const { criarOrcamento, criarClienteGemini } = require('../lib/nucleo.cjs');
const { lerCenarios } = require('../simular_tenant.cjs');
const { TENANT_PROFILES } = require('../../../n8n/sources/salon/tenant_profiles.cjs');

const raiz = path.join(__dirname, '../../..');

test('tenants.cjs registra ic_salon e rharo com suas pastas próprias', () => {
  assert.deepEqual(TENANTS.ic_salon, { ext: null, pasta: 'ic_saloon' });
  assert.deepEqual(TENANTS.rharo, { ext: null, pasta: 'rharo' });
});

test('tenants.cjs registra arte_bronze, e o adaptador aceita só a identidade dela', () => {
  const { arte_bronze: arteBronze, rharo } = TENANT_PROFILES;
  assert.deepEqual(TENANTS.arte_bronze, { ext: null, pasta: 'arte_bronze' });
  const rota = { tenant_id: arteBronze.tenant_id, tenant_slug: 'arte_bronze', instance: 'testes_arte_bronze' };
  assert.equal(adaptadorSalon.perfilDaRota(rota), arteBronze);
  assert.equal(adaptadorSalon.aceita({ ...rota, instance: 'testes' }), false);
  assert.equal(adaptadorSalon.aceita({ ...rota, tenant_id: rharo.tenant_id }), false);
});

test('adaptador do simulador aceita apenas identidades válidas de ic_salon e rharo', () => {
  const { ic_salon: salon, rharo } = TENANT_PROFILES;
  assert.equal(adaptadorSalon.aceita({ tenant_id: salon.tenant_id, tenant_slug: 'ic_salon', instance: 'ic_saloon' }), true);
  assert.equal(adaptadorSalon.aceita({ tenant_id: rharo.tenant_id, tenant_slug: 'rharo', instance: 'testes' }), true);
  assert.equal(adaptadorSalon.perfilDaRota({ tenant_id: rharo.tenant_id, tenant_slug: 'rharo', instance: 'testes' }), rharo);

  for (const invalida of [
    { tenant_id: salon.tenant_id, tenant_slug: 'rharo', instance: 'testes' },
    { tenant_id: rharo.tenant_id, tenant_slug: 'ic_salon', instance: 'testes' },
    { tenant_id: rharo.tenant_id, tenant_slug: 'rharo', instance: 'ic_saloon' },
    { tenant_id: rharo.tenant_id, tenant_slug: 'rharo', instance: 'outra' },
    {},
  ]) {
    assert.equal(adaptadorSalon.aceita(invalida), false, JSON.stringify(invalida));
  }
});

test('envDoNo e codigoDoNo usam sufixo, instância e arquivo de workflow do perfil', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-sim-salon-'));
  try {
    for (const perfil of [TENANT_PROFILES.ic_salon, TENANT_PROFILES.rharo]) {
      const arquivo = path.join(dir, perfil.workflow_file);
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      fs.writeFileSync(arquivo, JSON.stringify({
        nodes: [{ name: 'CORE | Motor conversacional', type: 'n8n-nodes-base.code', parameters: { jsCode: '// ' + perfil.tenant_slug } }],
      }));
    }

    const envSalon = adaptadorSalon.envDoNo(dir, TENANT_PROFILES.ic_salon);
    assert.equal(envSalon.EVOLUTION_INSTANCE_IC_SALON, 'ic_saloon');
    assert.equal(envSalon.NORIA_INGRESS_FORWARD_TOKEN_IC_SALON, 'simulador');
    assert.equal(adaptadorSalon.codigoDoNo(dir, TENANT_PROFILES.ic_salon), '// ic_salon');

    const envRharo = adaptadorSalon.envDoNo(dir, TENANT_PROFILES.rharo);
    assert.equal(envRharo.EVOLUTION_INSTANCE_RHARO, 'testes');
    assert.equal(envRharo.NORIA_INGRESS_FORWARD_TOKEN_RHARO, 'simulador');
    assert.equal(envRharo.EVOLUTION_INSTANCE_IC_SALON, undefined);
    assert.equal(adaptadorSalon.codigoDoNo(dir, TENANT_PROFILES.rharo), '// rharo');

    assert.throws(() => adaptadorSalon.envDoNo(dir), /TENANT_ENGINE_PROFILE_INVALID/);
    assert.throws(() => adaptadorSalon.codigoDoNo(dir), /TENANT_ENGINE_PROFILE_INVALID/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cenários do Rharo são válidos e trazem saudação e pedido de preço', () => {
  const cenarios = lerCenarios(path.join(raiz, 'clients/rharo/simulador/cenarios.json'));
  assert.deepEqual(Object.keys(cenarios), ['saudacao', 'pedido_de_preco', 'com_quem_falo']);
  assert.equal(cenarios.saudacao.turnos.length, 1);
  assert.equal(cenarios.pedido_de_preco.turnos.length, 1);
});

test('criarHttpRequest repassa timeout, aborta chamada lenta e registra duração/limite no relatório', async () => {
  const orcamento = criarOrcamento({ env: {} });
  const URL_FLASH = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent';
  const URL_MAIN = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent';
  const fetchFalso = async (_url, opcoes) => {
    const corpo = JSON.parse(opcoes.body);
    const instrucao = String(corpo?.system_instruction?.parts?.[0]?.text || '');
    if (instrucao.startsWith('Valide a resposta do salão')) {
      return new Promise((resolve) => setTimeout(() => resolve({
        status: 200, ok: true,
        text: async () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"allowed":true}' }] } }] }),
      }), 35));
    }
    return {
      status: 200, ok: true,
      text: async () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Olá!' }] } }] }),
    };
  };

  const sessao = { gemini: criarClienteGemini({ chave: 'k', orcamento, env: {}, fetchImpl: fetchFalso }) };
  const registro = { gemini: 0, chamadas: [], chamadasDetalhes: [], duracaoMs: 120, rpcs: [], bloqueadas: [], enviados: [], fila: 'done', followups: false };
  const httpRequest = adaptadorSalon.criarHttpRequest({ sessao, rpcs: {}, registro });

  await httpRequest({
    method: 'POST', url: URL_MAIN, timeout: 15000,
    body: { system_instruction: { parts: [{ text: 'AGENDAMENTOS CONHECIDOS PELO SISTEMA' }] } },
  });
  await httpRequest({
    method: 'POST', url: URL_FLASH, timeout: 55000,
    body: { system_instruction: { parts: [{ text: 'Valide a resposta do salão.' }] } },
  });

  assert.equal(registro.chamadasDetalhes.length, 2);
  assert.equal(registro.chamadasDetalhes[0].limiteMs, 15000);
  assert.equal(registro.chamadasDetalhes[0].papelCurto, 'redação');
  assert.equal(registro.chamadasDetalhes[1].limiteMs, 55000);
  assert.equal(registro.chamadasDetalhes[1].papelCurto, 'revisor');
  assert.ok(registro.chamadasDetalhes[1].duracaoMs >= 20);

  const anterior = process.env.SIM_DETALHE;
  try {
    delete process.env.SIM_DETALHE;
    const resumido = adaptadorSalon.relatorio(['oi'], { saida: { ok: true }, registro, resposta: {}, pedidos: [] }).join('\n');
    assert.match(resumido, /\[tempo\] turno 0,1 s \| maior chamada \d+,\d s \(gemini-flash-latest, revisor\)/);
    assert.doesNotMatch(resumido, /\[gemini 1\]/);

    process.env.SIM_DETALHE = '1';
    const detalhado = adaptadorSalon.relatorio(['oi'], { saida: { ok: true }, registro, resposta: {}, pedidos: [] }).join('\n');
    assert.match(detalhado, /\[gemini 1\] gemini-2\.5-flash-lite \| .* \| \d+,\d s \(limite 15 s\) \| fim=STOP/);
    assert.match(detalhado, /\[gemini 2\] gemini-flash-latest \| Valide a resposta do salão\. \| \d+,\d s \(limite 55 s\) \| fim=STOP/);
  } finally {
    if (anterior === undefined) delete process.env.SIM_DETALHE;
    else process.env.SIM_DETALHE = anterior;
  }

  // Timeout estourado: aborta no prazo pedido e registra o erro com limite.
  const erro = await httpRequest({
    method: 'POST', url: URL_FLASH, timeout: 10,
    body: { system_instruction: { parts: [{ text: 'Valide a resposta do salão.' }] } },
  }).catch((e) => e);
  assert.equal(erro.message, 'timeout of 10ms exceeded');
  assert.match(registro.chamadas.at(-1), /gemini-flash-latest \| Valide a resposta do salão\. \| \d+,\d s \(limite 0,0 s\) \| ERRO timeout of 10ms exceeded/);
});

test('relatorio exibe linha [teto] explícita quando chamadasDetalhes registra SIM_TETO_DE_CHAMADAS_ATINGIDO mesmo sem SIM_DETALHE', () => {
  const anterior = process.env.SIM_DETALHE;
  try {
    delete process.env.SIM_DETALHE;
    const registro = {
      gemini: 6,
      chamadas: [],
      chamadasDetalhes: [
        { modelo: 'gemini-3.5-flash-lite', papelCurto: 'redação', duracaoMs: 1200, limiteMs: 15000, fim: 'STOP', erro: null },
        { modelo: 'gemini-3.6-flash', papelCurto: 'revisor', duracaoMs: 10, limiteMs: 40000, fim: null, erro: 'SIM_TETO_DE_CHAMADAS_ATINGIDO:5' },
      ],
      duracaoMs: 23000,
      rpcs: [],
      bloqueadas: [],
      enviados: [],
      fila: 'fail:HTTP_REQUEST_FAILED',
      followups: false,
    };
    const texto = adaptadorSalon.relatorio(['oi'], { saida: { ok: false, error: 'HTTP_REQUEST_FAILED' }, registro, resposta: {}, pedidos: [] }).join('\n');
    assert.match(texto, /\[teto\] SIM_TETO_DE_CHAMADAS_ATINGIDO:5 \(aumente com SIM_MAX_CHAMADAS\)/);
  } finally {
    if (anterior === undefined) delete process.env.SIM_DETALHE;
    else process.env.SIM_DETALHE = anterior;
  }
});

// Flyer do salão (09/12/2026): a imagem é simulada como o texto e aparece no relatório; nada sai para o WhatsApp.
test('envio de imagem pela Evolution é simulado e aparece no relatório como imagem', async () => {
  const sessao = { enviados: [] };
  const registro = { gemini: 0, chamadas: [], chamadasDetalhes: [], duracaoMs: 0, rpcs: [], bloqueadas: [], enviados: [], fila: 'done', followups: false };
  const httpRequest = adaptadorSalon.criarHttpRequest({ sessao, rpcs: {}, registro });
  const enviado = await httpRequest({ method: 'POST', url: 'https://evolution.simulador/message/sendMedia/testes',
    body: { number: '5521900000000', mediatype: 'image', media: 'https://x/endereco.jpg', fileName: 'endereco.jpg', caption: '' } });
  assert.match(enviado.key.id, /^SIM/);
  assert.equal(sessao.enviados[0].tipo, 'foto');
  assert.deepEqual(registro.enviados, ['[imagem endereco.jpg]']);
  await assert.rejects(httpRequest({ method: 'POST', url: 'https://evolution.simulador/message/sendAudio/testes', body: {} }),
    /SIM_EVOLUTION_NAO_SIMULADO/);
});

test('o resultado do turno é a resposta em texto, não o evento do flyer que sai depois, e o relatório diz o que houve com o flyer', () => {
  const chat = '5521900000000@s.whatsapp.net';
  const texto = { external_conversation_id: chat, direction: 'outbound', service: 'geral', raw_payload: { reply_actions: { flyer_requested: 'endereco' } } };
  const flyer = { external_conversation_id: chat, direction: 'outbound', service: 'assistant_flyer', raw_payload: { flyer_id: 'endereco' } };
  const outro = { external_conversation_id: 'outro@s.whatsapp.net', direction: 'outbound', service: 'geral', raw_payload: {} };
  assert.equal(adaptadorSalon.respostaDoTurno([texto, flyer, outro], chat), texto);
  const registro = { gemini: 2, chamadas: [], chamadasDetalhes: [], duracaoMs: 10, rpcs: [], bloqueadas: [], enviados: ['Oi'], fila: 'done', followups: false };
  const relatorio = adaptadorSalon.relatorio(['Onde fica?'], { registro, resposta: texto, pedidos: [],
    saida: { ok: true, flyer_delivery: { sent: false, skipped: 'already_sent_in_session', flyer_id: 'endereco' } } });
  const linhas = Array.isArray(relatorio) ? relatorio.join('\n') : String(relatorio);
  assert.match(linhas, /\[flyer\] endereco: não enviado \(already_sent_in_session\)/);
  assert.match(linhas, /ações=flyer_requested:endereco/);
});
