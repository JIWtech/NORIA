'use strict';
// Trava de arquivo baseada em O_EXCL com PID e retomada automática de processo morto.

const fs = require('node:fs');
const path = require('node:path');

const MAX_TENTATIVAS = 3;

// Verifica se um PID ainda existe no sistema operacional.
function verificarProcessoVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    // EPERM indica que o processo existe, mas pertence a outro usuário.
    if (erro && erro.code === 'EPERM') return true;
    return false;
  }
}

function extrairPid(conteudo) {
  const texto = String(conteudo || '').trim();
  if (!/^\d+$/.test(texto)) return null;
  const valor = Number.parseInt(texto, 10);
  return Number.isSafeInteger(valor) && valor > 0 ? valor : null;
}

function tentarCriarArquivoTrava(fsImpl, arquivo, pid) {
  try {
    fsImpl.writeFileSync(arquivo, `${pid}\n`, { flag: 'wx', encoding: 'utf8' });
    return true;
  } catch (erro) {
    if (erro && erro.code === 'EEXIST') return false;
    throw erro;
  }
}

function criarLiberador(fsImpl, arquivo, pid) {
  let liberada = false;

  return function liberar() {
    if (liberada) return;
    liberada = true;

    try {
      const atual = extrairPid(fsImpl.readFileSync(arquivo, 'utf8'));
      // Só remove se a trava ainda pertencer a este processo.
      if (atual !== pid) return;
      fsImpl.unlinkSync(arquivo);
    } catch (erro) {
      if (erro && erro.code === 'ENOENT') return;
      throw erro;
    }
  };
}

// Adquire trava exclusiva no arquivo indicado; devolve liberar() ou null se ativa.
function adquirirTrava(
  arquivo,
  { fsImpl = fs, processoVivo = verificarProcessoVivo, pid = process.pid } = {},
) {
  if (typeof arquivo !== 'string' || arquivo.trim() === '') {
    throw new Error('caminho do arquivo de trava é obrigatório');
  }
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error('PID inválido para adquirir trava');
  }

  fsImpl.mkdirSync(path.dirname(arquivo), { recursive: true });

  for (let tentativa = 0; tentativa < MAX_TENTATIVAS; tentativa += 1) {
    if (tentarCriarArquivoTrava(fsImpl, arquivo, pid)) {
      return criarLiberador(fsImpl, arquivo, pid);
    }

    let conteudo;
    try {
      conteudo = fsImpl.readFileSync(arquivo, 'utf8');
    } catch (erro) {
      // Outro processo acabou de liberar a trava; tenta novamente.
      if (erro && erro.code === 'ENOENT') continue;
      throw erro;
    }

    const pidDono = extrairPid(conteudo);
    if (pidDono !== null && processoVivo(pidDono)) {
      return null;
    }

    // Trava órfã (processo morto ou conteúdo inválido): remove e tenta retomar.
    try {
      fsImpl.unlinkSync(arquivo);
    } catch (erro) {
      if (erro && erro.code !== 'ENOENT') throw erro;
    }
  }

  return null;
}

// Na subida do serviço: no contêiner o node tem sempre o mesmo PID, então a trava de um serviço morto
// à força parece viva e pararia o vigia para sempre. Trava mais velha que este processo não é dele.
function limparTravasAntigas(arquivos, { fsImpl = fs, inicioMs = Date.now() - process.uptime() * 1000 } = {}) {
  const removidas = [];
  for (const arquivo of arquivos) {
    try {
      if (fsImpl.statSync(arquivo).mtimeMs >= inicioMs) continue;
      fsImpl.unlinkSync(arquivo);
      removidas.push(arquivo);
    } catch (erro) {
      if (erro?.code !== 'ENOENT') throw erro;
    }
  }
  return removidas;
}

module.exports = {
  adquirirTrava,
  limparTravasAntigas,
  verificarProcessoVivo,
};
