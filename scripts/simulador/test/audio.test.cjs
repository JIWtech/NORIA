'use strict';
// Áudio no simulador: a fala é sintetizada, a transcrição é a do motor real. Sem rede (Gemini falso).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { lerFala, pcmParaWav, prepararAudios } = require('../lib/audio.cjs');
const { criarSessao } = require('../lib/sessao.cjs');

const raiz = path.join(__dirname, '../../..');
const TENANT = 'aaaaaaaa-1111-4222-8333-444444444444';
const CHAT = '550090000000@s.whatsapp.net';
const PCM = Buffer.alloc(480, 1);

function sessaoCom(geminiHttp, settings = {}) {
  return criarSessao({ raiz, geminiHttp, copia: { slug: 'loja_teste', tenant_id: TENANT, tabelas: {
    channels: [{ type: 'whatsapp', status: 'active', external_id: 'loja_teste', config: {} }],
    tenant_settings: [{ tenant_id: TENANT, settings: { ai_model: 'gemini-teste', whatsapp_audio_enabled: true, ...settings } }] } } });
}
const geminiFalso = (chamadas, transcricao) => async (method, url, headers, body) => {
  chamadas.push({ url, body });
  if (body.generationConfig.responseModalities) return { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: PCM.toString('base64') } }] } }] };
  return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(transcricao) }] } }] };
};

test('lê a marcação de áudio com e sem tom; texto comum não muda', () => {
  assert.deepEqual(lerFala('[áudio] quero ver os modelos'), { tom: null, fala: 'quero ver os modelos' });
  assert.deepEqual(lerFala('[áudio: irritado] cadê as fotos'), { tom: 'irritado', fala: 'cadê as fotos' });
  assert.equal(lerFala('quero ver os modelos'), null);
});

test('o PCM do Gemini vira WAV válido', () => {
  const wav = pcmParaWav(PCM, 24000);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(40), PCM.length);
});

test('a transcrição real do motor recebe o áudio e troca o texto do turno', async () => {
  const chamadas = [];
  const sessao = sessaoCom(geminiFalso(chamadas, { intelligible: true, text: 'Quero ver os modelos.' }));
  const { turno } = sessao.novoTurno(CHAT, await prepararAudios(sessao, ['[áudio] quero ver os modelos']));
  assert.equal(turno.messages[0].text, '[audio]', 'o turno chega como em produção, sem a fala');
  const motor = sessao.motor({ remoteJid: CHAT }, turno, { eventos: [] }, ['transcribeTurnAudio']);
  await motor.transcribeTurnAudio({ tenant: sessao.tenant, settings: { settings: sessao.settings() } });
  assert.equal(turno.messages[0].text, 'Quero ver os modelos.');
  assert.equal(chamadas.at(-1).body.contents[0].parts[0].inlineData.mimeType, 'audio/wav');
});

test('áudio desligado no tenant falha como em produção', async () => {
  const sessao = sessaoCom(geminiFalso([], {}), { whatsapp_audio_enabled: false });
  const { turno } = sessao.novoTurno(CHAT, await prepararAudios(sessao, ['[áudio] oi']));
  const motor = sessao.motor({ remoteJid: CHAT }, turno, { eventos: [] }, ['transcribeTurnAudio']);
  await assert.rejects(motor.transcribeTurnAudio({ tenant: sessao.tenant, settings: { settings: sessao.settings() } }), /audio_disabled_for_tenant/);
});
