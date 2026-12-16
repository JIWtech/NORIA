'use strict';
// Áudio do cliente no simulador. Um cenário escreve "[áudio] fala" ou "[áudio: irritado] fala"; a fala é sintetizada pelo
// Gemini e entra no turno como em produção ("[audio]" + arquivo). Quem transcreve é o motor real.
// A voz é sintética: prova o caminho do áudio, não sotaque, ruído ou gravação de celular.

const MARCA = /^\[áudio(?::\s*([^\]]+))?\]\s*(\S[\s\S]*)$/i;
const MODELO_DE_VOZ = 'gemini-2.5-flash-preview-tts';

function lerFala(texto) {
  const achado = MARCA.exec(String(texto || ''));
  return achado ? { tom: achado[1]?.trim() || null, fala: achado[2].trim() } : null;
}

// O Gemini devolve PCM de 16 bits, mono; o motor aceita WAV.
function pcmParaWav(pcm, taxa) {
  const cabecalho = Buffer.alloc(44);
  cabecalho.write('RIFF', 0);
  cabecalho.writeUInt32LE(36 + pcm.length, 4);
  cabecalho.write('WAVEfmt ', 8);
  cabecalho.writeUInt32LE(16, 16);
  cabecalho.writeUInt16LE(1, 20);
  cabecalho.writeUInt16LE(1, 22);
  cabecalho.writeUInt32LE(taxa, 24);
  cabecalho.writeUInt32LE(taxa * 2, 28);
  cabecalho.writeUInt16LE(2, 32);
  cabecalho.writeUInt16LE(16, 34);
  cabecalho.write('data', 36);
  cabecalho.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([cabecalho, pcm]);
}

async function sintetizar(geminiHttp, { tom, fala }, modelo) {
  const pedido = 'Leia em português do Brasil' + (tom ? ', com tom ' + tom : ', em tom de conversa') + ': ' + fala;
  const resposta = await geminiHttp('POST', 'https://generativelanguage.googleapis.com/v1beta/models/' + modelo + ':generateContent',
    { 'Content-Type': 'application/json' }, { contents: [{ role: 'user', parts: [{ text: pedido }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } } });
  const dados = resposta?.candidates?.[0]?.content?.parts?.find((parte) => parte.inlineData)?.inlineData;
  if (!dados?.data) throw new Error('SIM_AUDIO_SEM_VOZ');
  const taxa = Number((/rate=(\d+)/.exec(dados.mimeType || '') || [])[1]) || 24000;
  return { mimetype: 'audio/wav', base64: pcmParaWav(Buffer.from(dados.data, 'base64'), taxa).toString('base64') };
}

// Troca as falas marcadas por { audio }; os textos comuns passam como estão.
async function prepararAudios(sessao, textos, { modelo = process.env.SIM_MODELO_VOZ || MODELO_DE_VOZ } = {}) {
  const itens = [];
  for (const texto of textos) {
    const fala = lerFala(texto);
    itens.push(fala ? { audio: await sintetizar(sessao.gemini, fala, modelo) } : texto);
  }
  return itens;
}

module.exports = { lerFala, pcmParaWav, prepararAudios };
