'use strict';
// Validação, mascaramento e formatação dos relatórios e avisos do vigia.

const { ocultarSegredos, coletarSegredos } = require('./sanitizar.cjs');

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
]);

const ROTULOS_GEMINI = Object.freeze({
  aprovado: 'Gemini real aprovado',
  reprovado: 'Gemini real reprovado',
  nao_rodado: 'Gemini real não rodado',
});

const REGEX_EMAIL = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const REGEX_TELEFONE = /(?<![\w])(?:\+(?=\d|\s*\()|\((?=\d))?\d[\d\s().-]{6,}\d(?![\w])/g;
const REGEX_DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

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

function ehTextoNaoVazio(valor) {
  return typeof valor === 'string' && valor.trim() !== '';
}

function criarSanitizadorLivre(segredos) {
  return (texto) => mascarar(ocultarSegredos(texto, segredos));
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

  if (obj.tipo === 'correcao') {
    if (!ehTextoNaoVazio(obj.correcao_resumo)) {
      erros.push('campo obrigatorio ausente ou vazio: correcao_resumo');
    }
  } else if (obj.correcao_resumo !== null && typeof obj.correcao_resumo !== 'string') {
    erros.push('campo invalido: correcao_resumo');
  }

  if (obj.tipo === 'decisao_negocio') {
    if (!ehTextoNaoVazio(obj.pergunta)) {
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

  if (obj.tipo === 'correcao') {
    if (!ehTextoNaoVazio(obj.branch)) {
      erros.push('campo obrigatorio ausente ou vazio: branch');
    }
  } else if (obj.branch !== null && typeof obj.branch !== 'string') {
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

function formatarLinhaCorrecao(relatorio, sanitizarLivre) {
  const resumo = typeof relatorio.correcao_resumo === 'string'
    ? sanitizarLivre(relatorio.correcao_resumo.trim())
    : '';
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
function formatarMensagem({ grupo, relatorio, correcao, custoUsd, pedidoPor } = {}) {
  if (!relatorio || typeof relatorio !== 'object') {
    throw new Error('relatorio obrigatório para formatar mensagem');
  }

  const segredos = coletarSegredos({ grupo, relatorio, correcao });
  const sanitizarLivre = criarSanitizadorLivre(segredos);

  const tenant = relatorio.tenant || grupo?.tenant || 'tenant desconhecido';
  const cabecalho = [`🔎 ${tenant}`];

  if (typeof grupo?.ocorrencias === 'number' && grupo.ocorrencias > 0) {
    cabecalho.push(`${grupo.ocorrencias} ${grupo.ocorrencias === 1 ? 'ocorrência' : 'ocorrências'}`);
  }

  const hora = formatarHora(grupo?.ultimo);
  if (hora) cabecalho.push(hora);

  const linhas = [
    cabecalho.join(' · '),
    `O que o cliente viu: ${sanitizarLivre(relatorio.sintoma)}`,
    `Causa: ${sanitizarLivre(relatorio.causa)}`,
    `Detalhe técnico: ${sanitizarLivre(relatorio.detalhe_tecnico)}`,
    `Contexto: ${sanitizarLivre(relatorio.contexto)}`,
  ];

  if (relatorio.tipo === 'decisao_negocio' && relatorio.pergunta) {
    linhas.push(`Pergunta: ${sanitizarLivre(relatorio.pergunta)}`);
  } else if (relatorio.tipo === 'correcao') {
    const linhaCorrecao = formatarLinhaCorrecao(relatorio, sanitizarLivre);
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

  if (typeof pedidoPor === 'string' && pedidoPor.trim()) {
    linhas.push(`Ajuste pedido por ${sanitizarLivre(pedidoPor.trim())}.`);
  }
  linhas.push('Responda esta mensagem para conversar sobre o caso.');

  return ocultarSegredos(linhas.join('\n'), segredos);
}

function formatarAvisoPublicado(dados, sanitizarLivre) {
  const codigo = dados.codigo ? ` ${dados.codigo}` : '';
  const tenant = dados.tenant ? ` (${dados.tenant})` : '';
  const autor = dados.autor ? ` por ${sanitizarLivre(dados.autor)}` : '';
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

// Quando o n8n já foi alterado, a equipe precisa saber o que mudou e como voltar, mesmo se o resto falhou.
function linhasProducaoAlterada(dados, sanitizarLivre) {
  if (dados.publicado !== true) return [];
  const linhas = ['Produção JÁ FOI ALTERADA no n8n.'];
  if (dados.antes || dados.depois) linhas.push(`Versão: ${dados.antes || '?'} → ${dados.depois || '?'}`);
  if (Array.isArray(dados.workflows) && dados.workflows.length > 0) {
    linhas.push(`Workflows: ${dados.workflows.join(', ')}`);
  }
  if (dados.rollback) linhas.push(`Rollback: ${sanitizarLivre(dados.rollback)}`);
  const codigos = (Array.isArray(dados.desatualizadas) ? dados.desatualizadas : [])
    .map((item) => (typeof item === 'string' ? item : item?.codigo))
    .filter(Boolean);
  if (codigos.length > 0) linhas.push(`Desatualizadas (voltam na próxima checagem): ${codigos.join(', ')}`);
  return linhas;
}

function formatarValoresTetoDiario(dados) {
  const gasto = typeof dados.gastoUsd === 'number' && Number.isFinite(dados.gastoUsd)
    ? dados.gastoUsd
    : (typeof dados.custoUsd === 'number' && Number.isFinite(dados.custoUsd) ? dados.custoUsd : null);
  const teto = typeof dados.tetoUsd === 'number' && Number.isFinite(dados.tetoUsd)
    ? dados.tetoUsd
    : null;

  if (gasto !== null && teto !== null) {
    return ` (US$ ${gasto.toFixed(2)} / US$ ${teto.toFixed(2)})`;
  }
  if (teto !== null) return ` (teto US$ ${teto.toFixed(2)})`;
  if (gasto !== null) return ` (US$ ${gasto.toFixed(2)})`;
  return '';
}

// Formata avisos operacionais curtos para o grupo, mascarando campos livres e ocultando segredos.
function formatarAviso(tipo, dados = {}) {
  const d = dados && typeof dados === 'object' ? dados : {};
  const segredos = coletarSegredos(d);
  const sanitizarLivre = criarSanitizadorLivre(segredos);
  let texto;

  switch (tipo) {
    case 'falha_investigador': {
      const alvo = d.tenant ? ` (${d.tenant})` : '';
      const detalheLimpo = d.detalhe ? sanitizarLivre(d.detalhe) : '';
      const motivo = d.motivo || detalheLimpo || 'erro inesperado';
      const detalhe = d.motivo && detalheLimpo ? ` — ${detalheLimpo}` : '';
      texto = `⚠️ Falha ao investigar erro${alvo}: ${motivo}${detalhe}. O caso volta na próxima checagem.`;
      break;
    }
    case 'limite_plano': {
      const alvo = d.tenant ? ` ao investigar ${d.tenant}` : '';
      texto = `⏸️ Limite do plano do Claude atingido${alvo}. Nova tentativa na próxima janela.`;
      break;
    }
    case 'teto_diario': {
      const valores = formatarValoresTetoDiario(d);
      const detalhe = d.detalhe ? ` — ${sanitizarLivre(d.detalhe)}` : '';
      texto = `⏸️ Teto diário de custo do investigador atingido${valores}. Novas investigações retomam amanhã (UTC)${detalhe}.`;
      break;
    }
    case 'publicado': {
      texto = formatarAvisoPublicado(d, sanitizarLivre);
      break;
    }
    case 'recusado': {
      const codigo = d.codigo ? ` ${d.codigo}` : '';
      const autor = d.autor ? ` por ${sanitizarLivre(d.autor)}` : '';
      const motivo = d.motivo ? `: ${d.motivo}` : '';
      const detalhe = d.detalhe ? ` (${sanitizarLivre(d.detalhe)})` : '';
      texto = `🚫 Correção${codigo} recusada${autor}${motivo}${detalhe}.`;
      break;
    }
    case 'conflito_dev': {
      const codigo = d.codigo ? ` ${d.codigo}` : '';
      const alvo = d.tenant ? ` (${d.tenant})` : '';
      const branch = d.branch ? ` (branch ${d.branch})` : '';
      const detalhe = d.detalhe ? ` — ${sanitizarLivre(d.detalhe)}` : '';
      texto = [
        `⚠️ Correção${codigo}${alvo} já foi publicada, mas houve conflito ao integrar no dev${branch}${detalhe}. Resolva manualmente.`,
        ...linhasProducaoAlterada({ ...d, publicado: true }, sanitizarLivre).slice(1),
      ].join('\n');
      break;
    }
    case 'publicacao_interrompida': {
      const codigo = d.codigo ? ` ${d.codigo}` : '';
      const alvo = d.tenant ? ` (${d.tenant})` : '';
      const workflows = Array.isArray(d.workflows) && d.workflows.length > 0
        ? ` Workflows: ${d.workflows.join(', ')}.`
        : '';
      texto = `⚠️ A publicação da correção${codigo}${alvo} foi interrompida (o serviço caiu ou reiniciou no meio).${workflows} Confira no n8n se a versão mudou antes de qualquer nova publicação; a correção foi marcada como falha.`;
      break;
    }
    case 'sem_marcas': {
      texto = '⏸️ O vigia não investigou porque não há nenhuma marca no-ar/* no repositório. Rode o arranque das marcas (ops/vigia/README.md) para registrar o que está no ar.';
      break;
    }
    case 'fora_do_dev': {
      const nomes = (Array.isArray(d.nomes) ? d.nomes : []).map((nome) => `• ${sanitizarLivre(nome)}`);
      texto = [
        '⚠️ O que está no ar no n8n não bate com o código do dev:',
        ...nomes,
        'Não investigo erros deles até o dev no GitHub ter o mesmo código. Quando tiver, volto sozinho.',
      ].join('\n');
      break;
    }
    case 'sincronizacao_falhou': {
      const detalhe = d.detalhe ? ` (${sanitizarLivre(d.detalhe)})` : '';
      texto = `⚠️ Não consegui comparar o que está no ar com o dev${detalhe}. Não investigo nada até conseguir; tento de novo na próxima rodada.`;
      break;
    }
    case 'branch_divergente': {
      const alvo = d.tenant ? ` (${d.tenant})` : '';
      const esperado = d.esperado ? ` esperado ${d.esperado}` : '';
      const recebido = d.recebido ? `, recebido ${sanitizarLivre(d.recebido)}` : '';
      texto = `🚫 O investigador devolveu um branch diferente do criado para o caso${alvo} (${esperado.trim()}${recebido}). Nenhuma correção foi criada; o caso precisa de um humano.`;
      break;
    }
    case 'falha_publicacao': {
      const codigo = d.codigo ? ` ${d.codigo}` : '';
      const alvo = d.tenant ? ` (${d.tenant})` : '';
      const etapa = d.etapa ? ` na etapa ${d.etapa}` : '';
      const branch = d.branch ? ` (branch ${d.branch})` : '';
      const detalhe = d.detalhe ? `: ${sanitizarLivre(d.detalhe)}` : '';
      texto = [
        `❌ Falha ao publicar correção${codigo}${alvo}${etapa}${branch}${detalhe}.`,
        ...linhasProducaoAlterada(d, sanitizarLivre),
      ].join('\n');
      break;
    }
    case 'teto_conversa': {
      texto = 'Teto de custo do dia atingido; volto amanhã. publicar/recusar seguem funcionando.';
      break;
    }
    case 'ajuste_sem_mudanca': {
      texto = d.codigo
        ? `O ajuste terminou sem mudança no código. A correção ${d.codigo} continua valendo.`
        : 'O ajuste terminou sem mudança no código.';
      break;
    }
    case 'ajuste_falhou': {
      const codigo = d.codigo ? ` em ${d.codigo}` : '';
      const motivo = d.motivo ? ` (${d.motivo})` : '';
      const detalhe = d.detalhe ? `: ${sanitizarLivre(d.detalhe).replace(/[.\s]+$/, '')}` : '';
      const continua = d.codigo ? ` A correção ${d.codigo} continua como estava.` : '';
      texto = `⚠️ O ajuste${codigo} falhou${motivo}${detalhe}.${continua}`;
      break;
    }
    case 'ajuste_interrompido': {
      const codigos = Array.isArray(d.codigos) ? d.codigos.filter(Boolean) : [];
      const lista = codigos.length > 0 ? ` ${codigos.join(', ')}` : '';
      texto = `⚠️ O serviço reiniciou no meio de um ajuste. A correção${lista} voltou a valer como estava; peça o ajuste de novo se quiser.`;
      break;
    }
    case 'conversa_falhou': {
      texto = d.motivo === 'limite_plano'
        ? '⏸️ Limite do plano do Claude atingido. Mande de novo mais tarde.'
        : `⚠️ Não consegui responder agora (${d.motivo || 'erro'}). Mande de novo em instantes.`;
      break;
    }
    default:
      throw new Error(`Tipo de aviso desconhecido: ${String(tipo)}`);
  }

  return ocultarSegredos(texto, segredos);
}

module.exports = {
  validarRelatorio,
  mascarar,
  formatarMensagem,
  formatarAviso,
};
