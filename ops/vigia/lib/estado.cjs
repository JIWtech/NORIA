'use strict';
// Estado local do vigia (JSON com gravação atômica) e ciclo de vida dos códigos de aprovação.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const JANELA_24H_MS = 24 * 60 * 60 * 1000;
const ALFABETO_CODIGO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
const TAMANHO_CODIGO = 4;
const MAX_TENTATIVAS_CODIGO = 1000;
// Status em que o código já foi consumido.
const STATUS_USADOS = new Set(['aprovada', 'publicada', 'falhou', 'recusada']);

function estadoVazio() {
  return { pontoControle: null, assinaturas: {}, correcoes: [] };
}

function ehObjetoPlano(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function validarData(agora, nome = 'agora') {
  if (!(agora instanceof Date) || Number.isNaN(agora.getTime())) {
    throw new TypeError(`${nome} deve ser uma instância válida de Date`);
  }
}

function validarEstado(dados) {
  const pontoValido = dados && (dados.pontoControle === null || typeof dados.pontoControle === 'string');
  if (!ehObjetoPlano(dados) || !pontoValido || !ehObjetoPlano(dados.assinaturas) || !Array.isArray(dados.correcoes)) {
    throw new Error('Estado local inválido: estrutura inesperada');
  }
}

function chaveAssinatura(tenant, assinatura) {
  return `${tenant}::${assinatura}`;
}

function estaVencida(correcao, agora) {
  return agora.getTime() - new Date(correcao.criadaEm).getTime() >= JANELA_24H_MS;
}

function expirarPendentesVencidas(correcoes, agora) {
  for (const correcao of correcoes) {
    if (correcao.status === 'pendente' && estaVencida(correcao, agora)) {
      correcao.status = 'vencida';
      correcao.decididaEm = agora.toISOString();
    }
  }
}

function encontrarPendenteMaisAntiga(correcoes) {
  let maisAntiga = null;
  let menorTempo = Infinity;
  for (const correcao of correcoes) {
    if (correcao.status !== 'pendente') continue;
    const tempo = new Date(correcao.criadaEm).getTime();
    if (tempo < menorTempo) {
      menorTempo = tempo;
      maisAntiga = correcao;
    }
  }
  return maisAntiga;
}

function carregarEstado(arquivo, { fsImpl = fs } = {}) {
  let bruto;
  try {
    bruto = fsImpl.readFileSync(arquivo, 'utf8');
  } catch (erro) {
    if (erro && erro.code === 'ENOENT') {
      return estadoVazio();
    }
    throw erro;
  }

  let dados;
  try {
    dados = JSON.parse(bruto);
  } catch {
    throw new Error(`Estado local corrompido em ${path.basename(arquivo)}`);
  }

  validarEstado(dados);
  return dados;
}

function salvarEstado(arquivo, estado, { fsImpl = fs } = {}) {
  validarEstado(estado);
  const diretorio = path.dirname(arquivo);
  fsImpl.mkdirSync(diretorio, { recursive: true });

  // Arquivo temporário no mesmo diretório garante rename atômico no mesmo sistema de arquivos.
  const sufixo = crypto.randomBytes(6).toString('hex');
  const temporario = path.join(diretorio, `.${path.basename(arquivo)}.${process.pid}.${sufixo}.tmp`);
  const conteudo = `${JSON.stringify(estado, null, 2)}\n`;

  try {
    fsImpl.writeFileSync(temporario, conteudo, 'utf8');
    fsImpl.renameSync(temporario, arquivo);
  } catch (erro) {
    try {
      fsImpl.unlinkSync(temporario);
    } catch {
      // Ignora erro na limpeza do arquivo temporário para preservar o erro original.
    }
    throw erro;
  }
}

function gerarCodigo(existentes = new Set(), { sortearIndice = (max) => crypto.randomInt(0, max) } = {}) {
  for (let tentativa = 0; tentativa < MAX_TENTATIVAS_CODIGO; tentativa += 1) {
    let codigo = '';
    for (let i = 0; i < TAMANHO_CODIGO; i += 1) {
      codigo += ALFABETO_CODIGO[sortearIndice(ALFABETO_CODIGO.length)];
    }
    if (!existentes.has(codigo)) {
      return codigo;
    }
  }
  throw new Error('Não foi possível gerar um código de aprovação único');
}

function registrarAssinatura(estado, { assinatura, tenant, ocorrencias, agora }) {
  validarData(agora);
  const chave = chaveAssinatura(tenant, assinatura);
  const quantidade = Number.isFinite(ocorrencias) ? ocorrencias : 0;
  const atual = estado.assinaturas[chave];

  // A janela de 24 h conta a partir de vistaEm (momento da investigação), não da última ocorrência.
  const dentroDaJanela = atual && (agora.getTime() - new Date(atual.vistaEm).getTime() < JANELA_24H_MS);
  if (dentroDaJanela) {
    atual.ocorrencias += quantidade;
    atual.ultimaEm = agora.toISOString();
    return { nova: false };
  }

  estado.assinaturas[chave] = {
    assinatura,
    tenant,
    ocorrencias: quantidade,
    vistaEm: agora.toISOString(),
    ultimaEm: agora.toISOString(),
  };
  return { nova: true };
}

function criarCorrecao(
  estado,
  { assinatura, tenant, branch, base, workflows, agora, gerarCodigo: gerar = gerarCodigo },
) {
  validarData(agora);
  const existentes = new Set(estado.correcoes.map((c) => String(c.codigo).toUpperCase()));
  const codigo = String(gerar(existentes)).trim().toUpperCase();

  const correcao = {
    codigo,
    assinatura,
    tenant,
    branch,
    base,
    workflows: Array.isArray(workflows) ? [...workflows] : [],
    criadaEm: agora.toISOString(),
    status: 'pendente',
  };
  estado.correcoes.push(correcao);
  return correcao;
}

function decidirCorrecao(estado, { codigo, acao, agora }) {
  validarData(agora);
  if (acao !== 'publicar' && acao !== 'recusar') {
    throw new Error('Ação de correção inválida: use publicar ou recusar');
  }

  const codigoNormalizado = String(codigo || '').trim().toUpperCase();
  const correcao = estado.correcoes.find((c) => String(c.codigo).toUpperCase() === codigoNormalizado);
  if (!correcao) {
    return { ok: false, motivo: 'inexistente' };
  }

  if (correcao.status === 'desatualizada') {
    return { ok: false, motivo: 'desatualizado', correcao };
  }
  if (STATUS_USADOS.has(correcao.status)) {
    return { ok: false, motivo: 'usado', correcao };
  }
  if (correcao.status === 'vencida') {
    return { ok: false, motivo: 'vencido', correcao };
  }

  if (estaVencida(correcao, agora)) {
    correcao.status = 'vencida';
    correcao.decididaEm = agora.toISOString();
    return { ok: false, motivo: 'vencido', correcao };
  }

  if (acao === 'publicar') {
    expirarPendentesVencidas(estado.correcoes, agora);
    const maisAntiga = encontrarPendenteMaisAntiga(estado.correcoes);
    if (maisAntiga !== correcao) {
      return { ok: false, motivo: 'fora_de_ordem', correcao };
    }
    // Aprovada não é publicada: o publicador confirma o resultado com concluirPublicacao.
    correcao.status = 'aprovada';
    correcao.decididaEm = agora.toISOString();
    return { ok: true, correcao };
  }

  correcao.status = 'recusada';
  correcao.decididaEm = agora.toISOString();
  return { ok: true, correcao };
}

// Registra o resultado da publicação de uma correção aprovada: 'publicada' ou 'falhou' (com a etapa).
function concluirPublicacao(estado, { codigo, ok, etapa = null, agora }) {
  validarData(agora);
  const codigoNormalizado = String(codigo || '').trim().toUpperCase();
  const correcao = estado.correcoes.find((c) => String(c.codigo).toUpperCase() === codigoNormalizado);
  if (!correcao || correcao.status !== 'aprovada') {
    throw new Error(`Correção ${codigoNormalizado} não está aprovada`);
  }
  correcao.status = ok ? 'publicada' : 'falhou';
  correcao.concluidaEm = agora.toISOString();
  if (!ok) correcao.etapaFalha = etapa;
  return correcao;
}

function marcarDesatualizadas(estado, workflowsPublicados) {
  if (!Array.isArray(workflowsPublicados) || workflowsPublicados.length === 0) {
    return [];
  }
  const publicados = new Set(workflowsPublicados);
  const afetadas = [];

  for (const correcao of estado.correcoes) {
    if (correcao.status !== 'pendente' || !Array.isArray(correcao.workflows)) continue;
    if (correcao.workflows.some((wf) => publicados.has(wf))) {
      correcao.status = 'desatualizada';
      afetadas.push(correcao);
    }
  }
  return afetadas;
}

module.exports = {
  carregarEstado,
  salvarEstado,
  registrarAssinatura,
  criarCorrecao,
  decidirCorrecao,
  concluirPublicacao,
  marcarDesatualizadas,
  gerarCodigo,
};
