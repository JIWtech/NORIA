'use strict';
// Validação do relatório do investigador e mensagem do caso para o grupo. Os avisos ficam em avisos.cjs.

const { ocultarSegredos, coletarSegredos, mascarar } = require('./sanitizar.cjs');
const { descreverMomento, nomeDoCliente, descreverCusto } = require('./linguagem.cjs');
const { formatarAviso } = require('./avisos.cjs');

const TIPOS_RELATORIO = new Set(['correcao', 'decisao_negocio', 'sem_acao']);
const ESTADOS_GEMINI = new Set(['aprovado', 'reprovado', 'nao_rodado']);
const CAMPOS_PERMITIDOS = new Set([
  'tenant',
  'sintoma',
  'causa',
  'detalhe_tecnico',
  'contexto',
  'tipo',
  'correcao_resumo',
  'pergunta',
  'arquivos',
  'testes',
  'gemini_real',
  'workflows',
  'branch',
  'precisa_humano',
  'urgencia',
]);
const NAO_INFORMADO = 'Não informado.';

// Urgência que o investigador atribui ao caso: cor e nome que abrem a mensagem no grupo.
const URGENCIAS = Object.freeze({
  alta: { cor: '🔴', nome: 'alta' },
  media: { cor: '🟡', nome: 'média' },
  baixa: { cor: '🟢', nome: 'baixa' },
});
const URGENCIA_PADRAO = 'media';

const FRASES_GEMINI = Object.freeze({
  aprovado: 'Simulei uma conversa com a IA e deu certo.',
  reprovado: 'Simulei uma conversa com a IA e ainda não ficou bom.',
  nao_rodado: 'Não simulei uma conversa com a IA.',
});

function ehListaDeStrings(valor) {
  return Array.isArray(valor) && valor.every((item) => typeof item === 'string');
}

function ehTextoNaoVazio(valor) {
  return typeof valor === 'string' && valor.trim() !== '';
}

function ehTextoOuNulo(valor) {
  return valor === null || typeof valor === 'string';
}

// Valida manualmente os campos obrigatórios, tipos e invariantes do relatório.
function validarRelatorio(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, erros: ['relatorio deve ser um objeto'] };
  }

  const erros = [];

  for (const chave of Object.keys(obj)) {
    if (!CAMPOS_PERMITIDOS.has(chave)) {
      erros.push(`campo desconhecido: ${chave}`);
    }
  }

  for (const campo of ['tenant', 'sintoma', 'causa', 'detalhe_tecnico', 'contexto']) {
    if (!ehTextoNaoVazio(obj[campo])) {
      erros.push(`campo obrigatorio ausente ou vazio: ${campo}`);
    }
  }

  if (!TIPOS_RELATORIO.has(obj.tipo)) {
    erros.push('campo invalido: tipo');
  }

  // Um caso entregue à equipe pode não ter correção nem pergunta prontas.
  const exigidos = new Set();
  if (obj.precisa_humano !== true && obj.tipo === 'correcao') exigidos.add('correcao_resumo').add('branch');
  if (obj.precisa_humano !== true && obj.tipo === 'decisao_negocio') exigidos.add('pergunta');
  for (const campo of ['correcao_resumo', 'branch', 'pergunta']) {
    if (exigidos.has(campo)) {
      if (!ehTextoNaoVazio(obj[campo])) erros.push(`campo obrigatorio ausente ou vazio: ${campo}`);
    } else if (!ehTextoOuNulo(obj[campo]) && !(campo === 'pergunta' && obj[campo] === undefined)) {
      erros.push(`campo invalido: ${campo}`);
    }
  }

  if (!ehListaDeStrings(obj.arquivos)) {
    erros.push('campo invalido: arquivos');
  }

  if (typeof obj.testes !== 'string') {
    erros.push('campo invalido: testes');
  }

  if (!ESTADOS_GEMINI.has(obj.gemini_real)) {
    erros.push('campo invalido: gemini_real');
  }

  if (!ehListaDeStrings(obj.workflows)) {
    erros.push('campo invalido: workflows');
  }

  if (typeof obj.precisa_humano !== 'boolean') {
    erros.push('campo invalido: precisa_humano');
  }

  if (obj.urgencia !== undefined && !Object.hasOwn(URGENCIAS, obj.urgencia)) {
    erros.push('campo invalido: urgencia');
  }

  return { ok: erros.length === 0, erros };
}

function textoOuNulo(valor) {
  return ehTextoNaoVazio(valor) ? valor.trim() : null;
}

// A análise já foi paga: um relatório útil com lacunas vira caso para a equipe em vez de ser jogado fora.
// Sem branch e resumo não existe o que publicar, então `precisa_humano` nunca fica falso.
function completarRelatorio(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const valor = {
    ...obj,
    detalhe_tecnico: textoOuNulo(obj.detalhe_tecnico) || NAO_INFORMADO,
    contexto: textoOuNulo(obj.contexto) || NAO_INFORMADO,
    correcao_resumo: textoOuNulo(obj.correcao_resumo),
    pergunta: textoOuNulo(obj.pergunta),
    branch: textoOuNulo(obj.branch),
    arquivos: obj.arquivos ?? [],
    workflows: obj.workflows ?? [],
    testes: obj.testes ?? '',
    gemini_real: obj.gemini_real ?? 'nao_rodado',
    urgencia: obj.urgencia ?? URGENCIA_PADRAO,
  };
  const semCorrecao = valor.tipo === 'correcao' && !(valor.branch && valor.correcao_resumo);
  const semPergunta = valor.tipo === 'decisao_negocio' && !valor.pergunta;
  if (semCorrecao || semPergunta) valor.precisa_humano = true;
  return valor;
}

// Validador usado com o Claude: devolve também o relatório completado.
function aceitarRelatorio(obj) {
  const valor = completarRelatorio(obj);
  return { ...validarRelatorio(valor), valor };
}

function descreverOcorrencias(grupo, agora) {
  const vezes = grupo?.ocorrencias;
  const quando = descreverMomento(grupo?.ultimo, agora);
  if (typeof vezes !== 'number' || vezes <= 0) return quando;
  if (vezes === 1) return quando ? `1 vez, ${quando}` : '1 vez';
  return quando ? `${vezes} vezes, a última ${quando}` : `${vezes} vezes`;
}

function comPontoFinal(texto) {
  return /[.!?…]$/.test(texto) ? texto : `${texto}.`;
}

function linhaTestes(relatorio, limpar) {
  const texto = limpar(relatorio.testes);
  if (relatorio.tipo !== 'correcao' && !texto) return [];
  const partes = [texto && comPontoFinal(texto), FRASES_GEMINI[relatorio.gemini_real]].filter(Boolean);
  return [`*Testes:* ${partes.join(' ')}`];
}

// O que a equipe precisa fazer agora: decidir, publicar, olhar ou nada.
function linhasProximoPasso({ relatorio, correcao, limpar }) {
  if (relatorio.precisa_humano) {
    return ['🙋 Esse eu não consigo resolver sozinha. Alguém da equipe precisa olhar.'];
  }
  if (relatorio.tipo === 'sem_acao') return ['👍 Não precisa mudar nada.'];
  if (relatorio.tipo === 'decisao_negocio') {
    return relatorio.pergunta ? [`❓ *Preciso que vocês decidam:* ${limpar(relatorio.pergunta)}`] : [];
  }
  if (!correcao?.codigo) return ['🙋 Essa mudança ainda não dá pra publicar. Alguém da equipe precisa olhar.'];
  return [
    `Pra colocar no ar, mande: publicar ${correcao.codigo}`,
    `Pra descartar, mande: recusar ${correcao.codigo}`,
  ];
}

// Mensagem do caso no grupo. A parte técnica (arquivo, função, workflow) fica para quem perguntar na conversa.
// `custo` completa o custoUsd: { cotacao, tetoDiaUsd, gastoHojeUsd, plano } (veja descreverCusto).
function formatarMensagem({ grupo, relatorio, correcao, custoUsd, custo = {}, pedidoPor, nomes, agora = new Date() } = {}) {
  if (!relatorio || typeof relatorio !== 'object') {
    throw new Error('relatorio obrigatório para formatar mensagem');
  }

  const segredos = coletarSegredos({ grupo, relatorio, correcao });
  const limpar = (texto) => mascarar(ocultarSegredos(texto, segredos)).trim();

  const nome = nomeDoCliente(grupo?.tenant, nomes) || nomeDoCliente(relatorio.tenant, nomes) || 'Parte interna do sistema';
  const urgencia = URGENCIAS[relatorio.urgencia] || URGENCIAS[URGENCIA_PADRAO];
  const cabecalho = [`${urgencia.cor} *${nome}*`, `urgência ${urgencia.nome}`, descreverOcorrencias(grupo, agora)]
    .filter(Boolean).join(' · ');

  const resumo = limpar(relatorio.correcao_resumo);
  const explicacao = [
    `*O que aconteceu:* ${limpar(relatorio.sintoma)}`,
    `*Por quê:* ${limpar(relatorio.causa)}`,
    ...(relatorio.contexto && relatorio.contexto !== NAO_INFORMADO ? [`*Mais contexto:* ${limpar(relatorio.contexto)}`] : []),
    ...(relatorio.tipo === 'correcao' && resumo ? [`*${relatorio.precisa_humano ? 'O que dá pra fazer' : 'O que eu mudei'}:* ${resumo}`] : []),
    ...linhaTestes(relatorio, limpar),
  ];

  const linhaCusto = descreverCusto({ ...custo, custoUsd });
  const rodape = [
    ...(ehTextoNaoVazio(pedidoPor) ? [`Ajuste pedido por ${limpar(pedidoPor)}.`] : []),
    ...(linhaCusto ? [linhaCusto] : []),
    'Quer saber mais, inclusive a parte técnica? É só responder esta mensagem.',
  ];

  const blocos = [[cabecalho], explicacao, linhasProximoPasso({ relatorio, correcao, limpar }), rodape];
  return ocultarSegredos(
    blocos.filter((bloco) => bloco.length > 0).map((bloco) => bloco.join('\n')).join('\n\n'),
    segredos,
  );
}

module.exports = {
  validarRelatorio,
  aceitarRelatorio,
  mascarar,
  formatarMensagem,
  formatarAviso,
};
