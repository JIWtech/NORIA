'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { criarIdentidadeRobo } = require('../lib/identidade_robo.cjs');
const { criarClienteEvolution, lerMensagem, lerAutorizados } = require('../lib/whatsapp.cjs');

const FIXTURES = require(path.join(__dirname, 'fixtures', 'evolution_conversa.json'));
const GRUPO_JID = '120363000000000001@g.us';
const NUMERO = '5521900000000@s.whatsapp.net';
const LID = '123456789012345@lid';
// Formato que a Evolution devolve em /group/participants.
const PARTICIPANTES = [
  { id: '999999999999999@lid', phoneNumber: '5521999990001@s.whatsapp.net', admin: null },
  { id: LID, phoneNumber: NUMERO, admin: 'admin' },
];

test('com só o número cadastrado, a citação que chega com o LID do robô passa a ser reconhecida', async () => {
  const roboIds = [NUMERO];
  const payload = structuredClone(FIXTURES.resposta_citada);
  payload.data.message.extendedTextMessage.contextInfo.participant = LID;
  const ler = () => lerMensagem(payload, {
    grupoJid: GRUPO_JID, autorizados: lerAutorizados('João:5521999990001'), roboIds,
  });
  assert.equal(ler().citaRobo, false);

  await criarIdentidadeRobo({ roboIds, listarParticipantes: async () => PARTICIPANTES }).completar();
  assert.deepEqual(roboIds, [NUMERO, LID]);
  assert.equal(ler().citaRobo, true);
});

test('com só o LID cadastrado, descobre o número', async () => {
  const roboIds = [LID];
  await criarIdentidadeRobo({ roboIds, listarParticipantes: async () => PARTICIPANTES }).completar();
  assert.deepEqual(roboIds, [LID, NUMERO]);
});

test('sem nenhum ID cadastrado não consulta nada: as menções seguem desligadas', async () => {
  const roboIds = [];
  let consultas = 0;
  await criarIdentidadeRobo({ roboIds, listarParticipantes: async () => { consultas += 1; return PARTICIPANTES; } }).completar();
  assert.equal(consultas, 0);
  assert.deepEqual(roboIds, []);
});

test('falha na consulta não derruba nada, não expõe números e é tentada de novo até dar certo', async () => {
  const roboIds = [NUMERO];
  const respostas = [new Error('fora do ar'), [PARTICIPANTES[0]], PARTICIPANTES];
  const logs = [];
  let consultas = 0;
  const identidade = criarIdentidadeRobo({
    roboIds,
    listarParticipantes: async () => {
      const resposta = respostas[consultas];
      consultas += 1;
      if (resposta instanceof Error) throw resposta;
      return resposta;
    },
    aoLog: (msg) => logs.push(msg),
  });
  await identidade.completar();
  await identidade.completar();
  assert.deepEqual(roboIds, [NUMERO]);
  await identidade.completar();
  assert.deepEqual(roboIds, [NUMERO, LID]);
  await identidade.completar();
  assert.equal(consultas, 3);
  assert.match(logs[0], /fora do ar/);
  assert.doesNotMatch(logs.join('\n'), /\d{8,}/);
});

test('listarParticipantes consulta o grupo na instância e recusa resposta com erro', async () => {
  const chamadas = [];
  let resposta = { ok: true, status: 200, json: async () => ({ participants: PARTICIPANTES }) };
  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local/',
    chave: 'segredo-evo-teste',
    instancia: 'vigia bot',
    fetchImpl: async (url, init) => { chamadas.push({ url, init }); return resposta; },
  });
  assert.deepEqual(await cliente.listarParticipantes(GRUPO_JID), PARTICIPANTES);
  assert.equal(
    chamadas[0].url,
    'https://evo.exemplo.local/group/participants/vigia%20bot?groupJid=120363000000000001%40g.us',
  );
  assert.equal(chamadas[0].init.headers.apikey, 'segredo-evo-teste');

  resposta = { ok: false, status: 500, json: async () => ({}) };
  await assert.rejects(() => cliente.listarParticipantes(GRUPO_JID), /HTTP 500/);
  resposta = { ok: true, status: 200, json: async () => ({}) };
  assert.deepEqual(await cliente.listarParticipantes(GRUPO_JID), []);
});
