'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  criarClienteEvolution,
  lerMensagem,
  lerAutorizados,
  lerComando,
} = require('../lib/whatsapp.cjs');

const FIXTURES = require(path.join(__dirname, 'fixtures', 'evolution_conversa.json'));
const GRUPO_JID = '120363000000000001@g.us';
const ROBO_IDS = ['5521900000000@s.whatsapp.net', '123456789012345@lid'];
const AUTORIZADOS = lerAutorizados('João:5521999990001,Wesley:5521999990002');
const opcoes = { grupoJid: GRUPO_JID, autorizados: AUTORIZADOS, roboIds: ROBO_IDS };

test('lerAutorizados aceita Nome:número e número sozinho', () => {
  assert.deepEqual(lerAutorizados('João:5521999990001, 5511988887777'), [
    { nome: 'João', numero: '5521999990001' },
    { nome: '***7777', numero: '5511988887777' },
  ]);
  assert.deepEqual(lerAutorizados(''), []);
  assert.deepEqual(lerAutorizados('Ian:'), []);
});

test('resposta citada vira conversa com citadaId e o nome do autor', () => {
  const msg = lerMensagem(FIXTURES.resposta_citada, opcoes);
  assert.deepEqual(msg, {
    tipo: 'conversa',
    autor: { nome: 'João', numero: '5521999990001' },
    texto: 'por que você acha que é isso?',
    msgId: 'MSG-RESP-1',
    citadaId: 'BOT-MSG-1',
    mencionaRobo: false,
  });
});

test('menção ao robô pelo número vira conversa sem a menção no texto', () => {
  const msg = lerMensagem(FIXTURES.mencao_numero, opcoes);
  assert.equal(msg.tipo, 'conversa');
  assert.equal(msg.mencionaRobo, true);
  assert.equal(msg.citadaId, null);
  assert.equal(msg.texto, 'como está o salon hoje?');
  assert.equal(msg.autor.nome, 'Wesley');
});

test('menção pelo LID com autor LID e contextInfo no data', () => {
  const msg = lerMensagem(FIXTURES.mencao_lid_autor_lid, opcoes);
  assert.equal(msg.mencionaRobo, true);
  assert.equal(msg.texto, 'e a nubia?');
  assert.deepEqual(msg.autor, { nome: 'Wesley', numero: '5521999990002' });
});

test('mensagem sem citação e sem menção é ignorada', () => {
  assert.equal(lerMensagem(FIXTURES.sem_citacao_nem_mencao, opcoes), null);
});

test('autor fora da lista é ignorado', () => {
  assert.equal(lerMensagem(FIXTURES.resposta_citada, { ...opcoes, autorizados: lerAutorizados('Ian:5521999990009') }), null);
});

test('mensagem só com a menção, sem texto, é ignorada', () => {
  const payload = structuredClone(FIXTURES.mencao_numero);
  payload.data.message.extendedTextMessage.text = '@5521900000000';
  assert.equal(lerMensagem(payload, opcoes), null);
});

test('comando continua sendo comando mesmo citando o robô', () => {
  assert.deepEqual(lerMensagem(FIXTURES.comando_citado, opcoes), {
    tipo: 'comando',
    acao: 'publicar',
    codigo: 'AB2C',
    autor: '5521999990001',
    autorNome: 'João',
  });
  assert.deepEqual(lerComando(FIXTURES.comando_citado, opcoes), {
    acao: 'publicar',
    codigo: 'AB2C',
    autor: '5521999990001',
  });
  assert.equal(lerComando(FIXTURES.resposta_citada, opcoes), null);
});

test('lista antiga só com números continua funcionando nos comandos', () => {
  const r = lerComando(FIXTURES.comando_citado, { grupoJid: GRUPO_JID, autorizados: ['5521999990001'] });
  assert.equal(r.codigo, 'AB2C');
});

test('enviarTexto com citar manda quoted e devolve o id da mensagem', async () => {
  const chamadas = [];
  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: 'segredo-evo-teste',
    instancia: 'vigia-bot',
    fetchImpl: async (url, init) => {
      chamadas.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ key: { id: 'BOT-NOVA' } }) };
    },
  });

  const r = await cliente.enviarTexto(GRUPO_JID, 'resposta', { citar: { id: 'MSG-RESP-1', texto: 'pergunta' } });
  assert.deepEqual(r, { id: 'BOT-NOVA' });
  assert.deepEqual(chamadas[0], {
    number: GRUPO_JID,
    text: 'resposta',
    quoted: { key: { id: 'MSG-RESP-1' }, message: { conversation: 'pergunta' } },
  });
});

test('enviarTexto devolve id null quando a resposta não traz JSON', async () => {
  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: 'segredo-evo-teste',
    instancia: 'vigia-bot',
    fetchImpl: async () => ({ ok: true, status: 201, json: async () => { throw new Error('vazio'); } }),
  });
  assert.deepEqual(await cliente.enviarTexto(GRUPO_JID, 'oi'), { id: null });
});
