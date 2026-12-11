'use strict';
// Validação, mascaramento e formatação dos relatórios e avisos do vigia.

const TIPOS_RELATORIO = new Set(['correcao', 'decisao_negocio', 'sem_acao']);
const ESTADOS_GEMINI = new Set(['aprovado', 'reprovado', 'nao_rodado']);
const CAMPOS_PERMITIDOS = new Set([
  'tenant',
  'sintoma',
  'causa',
  'tipo',
  'correcao_resumo',
  'pergunta',
  'arquivos',
  'testes',
  'gemini_real',
  'workflows',
  'branch',
  'precisa_humano',
]);

const ROTULOS_GEMINI = Object.freeze({
  aprovado: 'Gemini real aprovado',
  reprovado: 'Gemini real reprovado',
  nao_rodado: 'Gemini real não rodado',
});

const REGEX_CHAVE_SEGREDO = /(?:key|token|secret|password)/i;
const REGEX_EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const REGEX_TELEFONE = /(?<![\w])(?:\+(?=\d|\s*\()|\((?=\d))?\d[\d\s().-]{6,}\d(?![\w])/g;
const REGEX_DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const REGEX_SEGREDO_INLINE = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Za-z0-9_]*)\s*([:=])\s*([^\s,'";)]+)/gi;
const REGEX_BEARER = /\b(Bearer)\s+([^\s,'";)]+)/gi;

// Formatador de hora em BRT (America/Sao_Paulo), independente do fuso do servidor.
const FORMATADOR_HORA_BRT = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function ehListaDeStrings(valor) {
  return Array.isArray(valor) && valor.every((item) => typeof item === 'string');
}

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function coletarSegredos(valor, destino = new Set(), visitados = new WeakSet()) {
  if (!valor || typeof valor !== 'object') return destino;
  if (visitados.has(valor)) return destino;
  visitados.add(valor);

  if (Array.isArray(valor)) {
    for (const item of valor) coletarSegredos(item, destino, visitados);
    return destino;
  }

  for (const [chave, item] of Object.entries(valor)) {
    if (REGEX_CHAVE_SEGREDO.test(chave) && typeof item === 'string' && item.trim()) {
      destino.add(item.trim());
    } else if (item && typeof item === 'object') {
      coletarSegredos(item, destino, visitados);
    }
  }
  return destino;
}

function ocultarSegredos(texto, segredos) {
  let saida = String(texto);
  const ordenados = Array.from(segredos).sort((a, b) => b.length - a.length);

  for (const segredo of ordenados) {
    if (segredo.length >= 4) {
      saida = saida.split(segredo).join('[OCULTO]');
    } else {
      saida = saida.replace(new RegExp(`\\b${escaparRegex(segredo)}\\b`, 'g'), '[OCULTO]');
    }
  }

  saida = saida.replace(REGEX_SEGREDO_INLINE, '$1$2[OCULTO]');
  saida = saida.replace(REGEX_BEARER, '$1 [OCULTO]');
  return saida;
}

// Valida manualmente os campos obrigatórios e tipos do esquema do investigador.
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

  for (const campo of ['tenant', 'sintoma', 'causa']) {
    if (typeof obj[campo] !== 'string' || obj[campo].trim() === '') {
      erros.push(`campo obrigatorio ausente ou vazio: ${campo}`);
    }
  }

  if (!TIPOS_RELATORIO.has(obj.tipo)) {
    erros.push('campo invalido: tipo');
  }

  if (obj.correcao_resumo !== null && typeof obj.correcao_resumo !== 'string') {
    erros.push('campo invalido: correcao_resumo');
  }

  if (obj.tipo === 'decisao_negocio') {
    if (typeof obj.pergunta !== 'string' || obj.pergunta.trim() === '') {
      erros.push('campo obrigatorio ausente ou vazio: pergunta');
    }
  } else if (obj.pergunta !== undefined && obj.pergunta !== null && typeof obj.pergunta !== 'string') {
    erros.push('campo invalido: pergunta');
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

  if (obj.branch !== null && typeof obj.branch !== 'string') {
    erros.push('campo invalido: branch');
  }

  if (typeof obj.precisa_humano !== 'boolean') {
    erros.push('campo invalido: precisa_humano');
  }

  return { ok: erros.length === 0, erros };
}

// Mascara e-mails e telefones com 8 ou mais dígitos, preservando datas ISO.
function mascarar(texto) {
  if (texto === null || texto === undefined) return '';
  let saida = String(texto);

  saida = saida.replace(REGEX_EMAIL, '$1***@$2');
  saida = saida.replace(REGEX_TELEFONE, (trecho) => {
    if (REGEX_DATA_ISO.test(trecho)) return trecho;
    const digitos = trecho.replace(/\D/g, '');
    if (digitos.length < 8) return trecho;
    return `****${digitos.slice(-4)}`;
  });

  return saida;
}

function formatarHora(data) {
  if (!data) return '';
  const instante = data instanceof Date ? data : new Date(data);
  if (Number.isNaN(instante.getTime())) return '';
  return FORMATADOR_HORA_BRT.format(instante);
}

function formatarLinhaCorrecao(relatorio) {
  const resumo = typeof relatorio.correcao_resumo === 'string' ? relatorio.correcao_resumo.trim() : '';
  const arquivos = Array.isArray(relatorio.arquivos) && relatorio.arquivos.length > 0
    ? relatorio.arquivos.join(', ')
    : '';

  if (resumo && arquivos) return `Correção: ${resumo} (${arquivos})`;
  if (resumo) return `Correção: ${resumo}`;
  if (arquivos) return `Correção: ${arquivos}`;
  if (relatorio.branch) return `Correção: branch ${relatorio.branch}`;
  return '';
}

// Formata a mensagem do relatório para o grupo seguindo o modelo do desenho.
function formatarMensagem({ grupo, relatorio, correcao, custoUsd } = {}) {
  if (!relatorio || typeof relatorio !== 'object') {
    throw new Error('relatorio obrigatório para formatar mensagem');
  }

  const tenant = relatorio.tenant || grupo?.tenant || 'tenant desconhecido';
  const cabecalho = [`🔎 ${tenant}`];

  if (typeof grupo?.ocorrencias === 'number' && grupo.ocorrencias > 0) {
    cabecalho.push(`${grupo.ocorrencias} ${grupo.ocorrencias === 1 ? 'ocorrência' : 'ocorrências'}`);
  }

  const hora = formatarHora(grupo?.ultimo);
  if (hora) cabecalho.push(hora);

  const linhas = [
    cabecalho.join(' · '),
    `O que o cliente viu: ${relatorio.sintoma}`,
    `Causa: ${relatorio.causa}`,
  ];

  if (relatorio.tipo === 'decisao_negocio' && relatorio.pergunta) {
    linhas.push(`Pergunta: ${relatorio.pergunta}`);
  } else if (relatorio.tipo === 'correcao') {
    const linhaCorrecao = formatarLinhaCorrecao(relatorio);
    if (linhaCorrecao) linhas.push(linhaCorrecao);
  } else if (relatorio.tipo === 'sem_acao') {
    linhas.push('Ação: nenhuma correção automática necessária.');
  }

  const rotuloGemini = ROTULOS_GEMINI[relatorio.gemini_real] || '';
  const textoTestes = typeof relatorio.testes === 'string' ? relatorio.testes.trim() : '';
  if (textoTestes && rotuloGemini) {
    linhas.push(`Testes: ${textoTestes}, ${rotuloGemini}.`);
  } else if (textoTestes) {
    linhas.push(`Testes: ${textoTestes}.`);
  } else if (relatorio.tipo === 'correcao' && rotuloGemini) {
    linhas.push(`Testes: ${rotuloGemini}.`);
  }

  if (Array.isArray(relatorio.workflows) && relatorio.workflows.length > 0) {
    linhas.push(`Afeta: ${relatorio.workflows.join(', ')}.`);
  }

  if (relatorio.precisa_humano) {
    linhas.push('Atenção: requer revisão humana.');
  }

  if (typeof custoUsd === 'number' && Number.isFinite(custoUsd)) {
    linhas.push(`Custo: US$ ${custoUsd.toFixed(2)}`);
  }

  if (relatorio.tipo === 'correcao' && !relatorio.precisa_humano && correcao && correcao.codigo) {
    linhas.push(`Responda: publicar ${correcao.codigo}  ·  recusar ${correcao.codigo}`);
  }

  const segredos = coletarSegredos({ grupo, relatorio, correcao });
  return mascarar(ocultarSegredos(linhas.join('\n'), segredos));
}

function formatarAvisoPublicado(dados) {
  const codigo = dados.codigo ? ` ${dados.codigo}` : '';
  const tenant = dados.tenant ? ` (${dados.tenant})` : '';
  const autor = dados.autor ? ` por ${dados.autor}` : '';
  const linhas = [`✅ Correção${codigo}${tenant} publicada${autor}.`];

  if (dados.antes || dados.depois) {
    linhas.push(`Versão: ${dados.antes || '?'} → ${dados.depois || '?'}`);
  }
  if (Array.isArray(dados.workflows) && dados.workflows.length > 0) {
    linhas.push(`Workflows: ${dados.workflows.join(', ')}`);
  }
  if (dados.rollback) {
    linhas.push(`Rollback: ${dados.rollback}`);
  }
  if (Array.isArray(dados.desatualizadas) && dados.desatualizadas.length > 0) {
    const codigos = dados.desatualizadas
      .map((item) => (typeof item === 'string' ? item : item?.codigo))
      .filter(Boolean);
    if (codigos.length > 0) {
      linhas.push(`Desatualizadas (voltam na próxima checagem): ${codigos.join(', ')}`);
    }
  }
  return linhas.join('\n');
}

// Formata avisos operacionais curtos para o grupo, sempre ocultando segredos e dados pessoais.
function formatarAviso(tipo, dados = {}) {
  const d = dados && typeof dados === 'object' ? dados : {};
  let texto;

  switch (tipo) {
    case 'falha_investigador': {
      const alvo = d.tenant ? ` (${d.tenant})` : '';
      const motivo = d.motivo || d.detalhe || 'erro inesperado';
      const detalhe = d.motivo && d.detalhe ? ` — ${d.detalhe}` : '';
      texto = `⚠️ Falha ao investigar erro${alvo}: ${motivo}${detalhe}. O caso volta na próxima checagem.`;
      break;
    }
    case 'limite_plano': {
      const alvo = d.tenant ? ` ao investigar ${d.tenant}` : '';
      texto = `⏸️ Limite do plano do Claude atingido${alvo}. Nova tentativa na próxima janela.`;
      break;
    }
    case 'publicado': {
      texto = formatarAvisoPublicado(d);
      break;
    }
    case 'recusado': {
      const codigo = d.codigo ? ` ${d.codigo}` : '';
      const autor = d.autor ? ` por ${d.autor}` : '';
      const motivo = d.motivo ? `: ${d.motivo}` : '';
      const detalhe = d.detalhe ? ` (${d.detalhe})` : '';
      texto = `🚫 Correção${codigo} recusada${autor}${motivo}${detalhe}.`;
      break;
    }
    case 'conflito_dev': {
      const codigo = d.codigo ? ` ${d.codigo}` : '';
      const alvo = d.tenant ? ` (${d.tenant})` : '';
      const branch = d.branch ? ` (branch ${d.branch})` : '';
      texto = `⚠️ Correção${codigo}${alvo} já foi publicada, mas houve conflito ao integrar no dev${branch}. Resolva manualmente.`;
      break;
    }
    default:
      throw new Error(`Tipo de aviso desconhecido: ${String(tipo)}`);
  }

  const segredos = coletarSegredos(d);
  return mascarar(ocultarSegredos(texto, segredos));
}

module.exports = {
  validarRelatorio,
  mascarar,
  formatarMensagem,
  formatarAviso,
};
