'use strict';
// Serializa os comandos git no clone compartilhado entre o vigia e o publicador.
// Cada comando pega a trava só enquanto roda: worktrees, tags, fetch e push nunca se atropelam,
// e nenhum dos dois fica parado esperando o build ou a investigação do outro.

const { adquirirTrava: adquirirTravaPadrao } = require('./trava.cjs');

const ESPERA_ENTRE_TENTATIVAS_MS = 200;
const TEMPO_MAXIMO_PADRAO_MS = 10 * 60 * 1000;

function esperarSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function esperarAsync(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function erroTravaOcupada(travaArquivo) {
  const erro = new Error(`TRAVA_GIT_OCUPADA: ${travaArquivo}`);
  erro.code = 'TRAVA_GIT_OCUPADA';
  return erro;
}

// Travas que um comando assíncrono deste processo segura agora.
const seguradasAqui = new Set();

function exigirTrava(travaArquivo) {
  if (typeof travaArquivo !== 'string' || !travaArquivo.trim()) {
    throw new Error('travaArquivo do git é obrigatório');
  }
}

// Versão síncrona, para quem usa execFileSync (vigia). Se quem segura a trava é um comando assíncrono deste
// mesmo processo, esperar aqui congelaria os dois (ele só termina com o processo livre): roda sem a trava,
// e as travas internas do git cuidam do encontro.
function comTravaGitSync(travaArquivo, fn, {
  adquirirTrava = adquirirTravaPadrao,
  esperar = esperarSync,
  agoraMs = Date.now,
  tempoMaximoMs = TEMPO_MAXIMO_PADRAO_MS,
} = {}) {
  exigirTrava(travaArquivo);
  const limite = agoraMs() + tempoMaximoMs;
  for (;;) {
    const liberar = adquirirTrava(travaArquivo);
    if (liberar) {
      try {
        return fn();
      } finally {
        liberar();
      }
    }
    if (seguradasAqui.has(travaArquivo)) return fn();
    if (agoraMs() >= limite) throw erroTravaOcupada(travaArquivo);
    esperar(ESPERA_ENTRE_TENTATIVAS_MS);
  }
}

// Versão assíncrona, para o publicador.
async function comTravaGit(travaArquivo, fn, {
  adquirirTrava = adquirirTravaPadrao,
  esperar = esperarAsync,
  agoraMs = Date.now,
  tempoMaximoMs = TEMPO_MAXIMO_PADRAO_MS,
} = {}) {
  exigirTrava(travaArquivo);
  const limite = agoraMs() + tempoMaximoMs;
  for (;;) {
    const liberar = adquirirTrava(travaArquivo);
    if (liberar) {
      seguradasAqui.add(travaArquivo);
      try {
        return await fn();
      } finally {
        seguradasAqui.delete(travaArquivo);
        liberar();
      }
    }
    if (agoraMs() >= limite) throw erroTravaOcupada(travaArquivo);
    await esperar(ESPERA_ENTRE_TENTATIVAS_MS);
  }
}

// Embrulha um rodar(comando, args, opcoes): só os comandos git passam pela trava.
function serializarGit(rodar, travaArquivo, opcoesTrava) {
  if (!travaArquivo) return rodar;
  return (comando, args, opcoes) => (comando === 'git'
    ? comTravaGit(travaArquivo, () => rodar(comando, args, opcoes), opcoesTrava)
    : rodar(comando, args, opcoes));
}

module.exports = {
  comTravaGit,
  comTravaGitSync,
  serializarGit,
};
