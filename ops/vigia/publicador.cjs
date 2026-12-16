'use strict';
// Servidor HTTP de webhook e orquestrador de comandos de aprovação/publicação do vigia.

const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const {
  ocultarSegredos,
  publicarCorrecao,
  criarClienteN8nPublicacao,
} = require('./lib/publicacao.cjs');
const { resolverCaminhos } = require('./lib/caminhos.cjs');
const { comTravaGitSync } = require('./lib/trava_git.cjs');
const { coletarSegredos } = require('./lib/sanitizar.cjs');
const { lerAutorizados, motivoIgnorada } = require('./lib/whatsapp.cjs');

const PREFIXO_WEBHOOK = '/webhook/';
const MAX_BYTES_PADRAO = 1024 * 1024;

const MOTIVOS_RECUSA = Object.freeze({
  inexistente: 'código inexistente',
  vencido: 'código vencido (mais de 24 h)',
  usado: 'código já utilizado',
  desatualizado: 'correção desatualizada',
  fora_de_ordem: 'existe correção mais antiga pendente ou em publicação',
  em_ajuste: 'a correção está em ajuste; aguarde o relatório novo',
});

function tokensIguais(recebido, esperado) {
  if (typeof recebido !== 'string' || typeof esperado !== 'string') return false;
  const bufRecebido = Buffer.from(recebido, 'utf8');
  const bufEsperado = Buffer.from(esperado, 'utf8');
  if (bufRecebido.length !== bufEsperado.length) return false;
  return crypto.timingSafeEqual(bufRecebido, bufEsperado);
}

function responderJson(res, status, objeto) {
  const corpo = JSON.stringify(objeto);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(corpo),
  });
  res.end(corpo);
}

function lerCorpoJson(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const pedacos = [];
    let total = 0;
    let encerrado = false;

    req.on('data', (chunk) => {
      if (encerrado) return;
      total += chunk.length;
      if (total > maxBytes) {
        encerrado = true;
        const erro = new Error('corpo excede limite');
        erro.statusHttp = 413;
        reject(erro);
        req.resume();
        return;
      }
      pedacos.push(chunk);
    });

    req.on('error', (erro) => {
      if (encerrado) return;
      encerrado = true;
      erro.statusHttp = 400;
      reject(erro);
    });

    req.on('end', () => {
      if (encerrado) return;
      encerrado = true;
      const texto = Buffer.concat(pedacos).toString('utf8').trim();
      if (!texto) {
        const erro = new Error('corpo vazio');
        erro.statusHttp = 400;
        reject(erro);
        return;
      }
      let dados;
      try {
        dados = JSON.parse(texto);
      } catch {
        const erro = new Error('json inválido');
        erro.statusHttp = 400;
        reject(erro);
        return;
      }
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) {
        const erro = new Error('corpo deve ser objeto json');
        erro.statusHttp = 400;
        reject(erro);
        return;
      }
      resolve(dados);
    });
  });
}

// Cria servidor HTTP para POST /webhook/<token>, respondendo rápido e enfileirando comandos um por vez.
function criarServidor({ token, aoComando, maxBytes = MAX_BYTES_PADRAO, aoErro } = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('token do webhook é obrigatório');
  }
  if (typeof aoComando !== 'function') {
    throw new Error('aoComando deve ser uma função');
  }

  const tokenEsperado = token.trim();
  let fila = Promise.resolve();
  // Conversa (inclusive o `parar`) não espera publicação: roda fora da fila serial.
  const imediatos = new Set();

  function enfileirar(payload) {
    if (typeof aoComando.ehImediato === 'function' && aoComando.ehImediato(payload)) {
      const tarefa = Promise.resolve()
        .then(() => aoComando(payload))
        .catch((erro) => {
          if (typeof aoErro === 'function') aoErro(erro);
        })
        .finally(() => imediatos.delete(tarefa));
      imediatos.add(tarefa);
      return;
    }
    fila = fila
      .then(() => aoComando(payload))
      .catch((erro) => {
        if (typeof aoErro === 'function') {
          aoErro(erro);
        }
      });
  }

  const servidor = http.createServer(async (req, res) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      responderJson(res, 404, { erro: 'nao_encontrado' });
      return;
    }

    if (!pathname.startsWith(PREFIXO_WEBHOOK)) {
      responderJson(res, 404, { erro: 'nao_encontrado' });
      return;
    }

    const tokenRecebido = pathname.slice(PREFIXO_WEBHOOK.length);
    if (!tokenRecebido || tokenRecebido.includes('/') || !tokensIguais(tokenRecebido, tokenEsperado)) {
      responderJson(res, 404, { erro: 'nao_encontrado' });
      return;
    }

    if (req.method !== 'POST') {
      responderJson(res, 405, { erro: 'metodo_nao_permitido' });
      return;
    }

    let payload;
    try {
      payload = await lerCorpoJson(req, maxBytes);
    } catch (erro) {
      const status = erro?.statusHttp || 400;
      responderJson(res, status, { erro: status === 413 ? 'corpo_muito_grande' : 'json_invalido' });
      return;
    }

    enfileirar(payload);
    responderJson(res, 202, { ok: true });
  });
  // Resolve quando todos os comandos já aceitos terminarem (usado no desligamento).
  servidor.aguardarFila = () => Promise.all([fila, ...imediatos]).then(() => undefined);
  return servidor;
}

function formatarAvisoSeguro(formatarAvisoFn, tipo, dados, segredos) {
  let texto;
  try {
    texto = formatarAvisoFn(tipo, dados);
  } catch (erro) {
    // Fallback defensivo caso relatorio.cjs pré-R1-C não reconheça falha_publicacao.
    if (tipo === 'falha_publicacao') {
      const codigo = dados.codigo ? ` ${dados.codigo}` : '';
      const etapa = dados.etapa ? ` na etapa ${dados.etapa}` : '';
      const detalhe = dados.detalhe ? `: ${dados.detalhe}` : '';
      texto = `❌ Falha na publicação da correção${codigo}${etapa}${detalhe}.`;
    } else {
      throw erro;
    }
  }
  return ocultarSegredos(texto, segredos);
}

// Monta o processador de eventos recebidos no webhook usando as interfaces da Tarefa 8 e R1.
function criarProcessadorComandos(deps = {}) {
  const {
    estadoArquivo,
    travaArquivo,
    grupoJid,
    autorizados,
    whatsapp,
    depsPublicacao = {},
    agora = () => new Date(),
    segredos = [],
    roboIds = [],
    conversador = null,
    aoLog = () => {},
  } = deps;

  if (!estadoArquivo) throw new Error('estadoArquivo é obrigatório');
  if (!grupoJid) throw new Error('grupoJid é obrigatório');
  if (!whatsapp || typeof whatsapp.enviarTexto !== 'function') {
    throw new Error('whatsapp.enviarTexto é obrigatório');
  }

  let cacheEstado = null;
  function obterEstadoMod() {
    if (!cacheEstado) cacheEstado = require('./lib/estado.cjs');
    return cacheEstado;
  }

  // Classifica a mensagem do grupo: comando (publicar/recusar), conversa com o robô ou nada.
  const lerMensagemFn = deps.lerComando
    ? (payload, opcoes) => {
      const comando = deps.lerComando(payload, opcoes);
      return comando ? { tipo: 'comando', ...comando } : null;
    }
    : (deps.lerMensagem || require('./lib/whatsapp.cjs').lerMensagem);
  const formatarAvisoFn = deps.formatarAviso || require('./lib/relatorio.cjs').formatarAviso;
  const publicarCorrecaoFn = deps.publicarCorrecao || publicarCorrecao;

  const atualizarEstadoFn = deps.atualizarEstado || ((...args) => obterEstadoMod().atualizarEstado(...args));
  const decidirCorrecaoFn = deps.decidirCorrecao || ((...args) => obterEstadoMod().decidirCorrecao(...args));
  const concluirPublicacaoFn = deps.concluirPublicacao || ((...args) => obterEstadoMod().concluirPublicacao(...args));
  const marcarDesatualizadasFn = deps.marcarDesatualizadas || ((...args) => obterEstadoMod().marcarDesatualizadas(...args));

  async function mutarEstado(fn) {
    if (travaArquivo) {
      return atualizarEstadoFn(estadoArquivo, fn, { travaArquivo });
    }
    return atualizarEstadoFn(estadoArquivo, fn);
  }

  async function enviarAviso(tipo, dados) {
    const dadosLimpos = {
      ...dados,
      ...(dados.detalhe !== undefined ? { detalhe: ocultarSegredos(dados.detalhe, segredos) } : {}),
    };
    const mensagem = formatarAvisoSeguro(formatarAvisoFn, tipo, dadosLimpos, segredos);
    await whatsapp.enviarTexto(grupoJid, mensagem);
  }

  const temConversador = Boolean(conversador && typeof conversador.receber === 'function');

  async function processarPayload(payload) {
    const mensagem = lerMensagemFn(payload, { grupoJid, autorizados, roboIds });
    if (!mensagem) {
      const motivo = temConversador ? motivoIgnorada(payload, { grupoJid, autorizados }) : null;
      if (motivo) aoLog(`[conversa] mensagem ignorada: ${motivo}`);
      return { ignorado: true };
    }
    if (mensagem.tipo === 'conversa') {
      // Sem conversador (CLI do publicador, ou conversa desligada) a conversa é ignorada.
      if (!conversador || typeof conversador.receber !== 'function') return { ignorado: true };
      await conversador.receber(mensagem);
      return { conversa: true };
    }
    if (mensagem.tipo !== 'comando') return { ignorado: true };
    // O aprovador registrado continua sendo o número.
    const comando = { codigo: mensagem.codigo, acao: mensagem.acao, autor: mensagem.autor };

    let decisao;
    await mutarEstado((estado) => {
      decisao = decidirCorrecaoFn(estado, {
        codigo: comando.codigo,
        acao: comando.acao,
        agora: agora(),
      });
    });

    if (!decisao || !decisao.ok) {
      const motivoCodigo = decisao?.motivo || 'inexistente';
      await enviarAviso('recusado', {
        codigo: comando.codigo,
        autor: comando.autor,
        motivo: MOTIVOS_RECUSA[motivoCodigo] || motivoCodigo,
      });
      return { ok: false, motivo: motivoCodigo };
    }

    if (comando.acao === 'recusar') {
      await enviarAviso('recusado', {
        codigo: comando.codigo,
        autor: comando.autor,
        motivo: 'recusada manualmente',
      });
      return { ok: true, acao: 'recusar', codigo: comando.codigo };
    }

    // Publicação roda fora da trava do estado para não bloquear o vigia.
    let resultado;
    try {
      resultado = await publicarCorrecaoFn(decisao.correcao, {
        ...depsPublicacao,
        aprovador: comando.autor,
        agora,
      });
    } catch (erro) {
      resultado = {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'inesperada',
        detalhe: ocultarSegredos(erro?.message || 'erro inesperado', segredos),
      };
    }

    // Decisão R1: com apply feito, status é sempre 'publicada' e marcarDesatualizadas sempre roda.
    const foiPublicado = Boolean(resultado?.publicado ?? resultado?.ok);
    const foiIntegrado = Boolean(resultado?.integrado ?? resultado?.ok);
    const workflowsPublicados = resultado?.workflowsPublicados || decisao.correcao.workflows || [];

    let desatualizadas = [];
    await mutarEstado((estado) => {
      concluirPublicacaoFn(estado, {
        codigo: decisao.correcao.codigo,
        ok: foiPublicado,
        etapa: resultado?.etapa ?? null,
        agora: agora(),
      });
      if (foiPublicado) {
        desatualizadas = marcarDesatualizadasFn(estado, workflowsPublicados) || [];
      }
    });

    if (foiPublicado && foiIntegrado) {
      await enviarAviso('publicado', {
        codigo: decisao.correcao.codigo,
        tenant: decisao.correcao.tenant,
        autor: comando.autor,
        antes: resultado.antes,
        depois: resultado.depois,
        workflows: workflowsPublicados,
        rollback: resultado.rollback,
        desatualizadas,
      });
    } else if (foiPublicado && resultado?.etapa === 'conflito_dev') {
      // Conflito no dev só gera o aviso conflito_dev (já publicado no n8n).
      await enviarAviso('conflito_dev', {
        codigo: decisao.correcao.codigo,
        tenant: decisao.correcao.tenant,
        branch: decisao.correcao.branch,
        autor: comando.autor,
        antes: resultado.antes,
        depois: resultado.depois,
        workflows: workflowsPublicados,
        rollback: resultado.rollback,
        desatualizadas,
      });
    } else {
      await enviarAviso('falha_publicacao', {
        codigo: decisao.correcao.codigo,
        tenant: decisao.correcao.tenant,
        autor: comando.autor,
        etapa: resultado?.etapa || 'desconhecida',
        detalhe: resultado?.detalhe || '',
        publicado: foiPublicado,
        antes: resultado?.antes,
        depois: resultado?.depois,
        rollback: resultado?.rollback,
        desatualizadas,
      });
    }

    return {
      ok: Boolean(resultado?.ok),
      publicado: foiPublicado,
      integrado: foiIntegrado,
      etapa: resultado?.etapa ?? null,
      desatualizadas,
    };
  }

  // O servidor roda na hora (fora da fila de publicação) o que for conversa com o robô.
  processarPayload.ehImediato = (payload) => {
    if (!temConversador) return false;
    const mensagem = lerMensagemFn(payload, { grupoJid, autorizados, roboIds });
    return Boolean(mensagem && mensagem.tipo === 'conversa');
  };
  return processarPayload;
}

// Correção 'aprovada' só existe durante uma publicação. Se o serviço subir e achar alguma, a publicação
// anterior foi interrompida (queda ou SIGTERM): marca como falha e avisa o grupo para conferir o n8n,
// senão decidirCorrecao recusaria todo 'publicar' seguinte com fora_de_ordem.
async function recuperarPublicacoesInterrompidas({
  estadoArquivo,
  travaArquivo,
  grupoJid,
  whatsapp,
  segredos = [],
  agora = () => new Date(),
  estadoMod = require('./lib/estado.cjs'),
  formatarAvisoFn = require('./lib/relatorio.cjs').formatarAviso,
} = {}) {
  const presas = [];
  await estadoMod.atualizarEstado(estadoArquivo, (estado) => {
    for (const correcao of estado.correcoes || []) {
      if (correcao.status !== 'aprovada') continue;
      estadoMod.concluirPublicacao(estado, { codigo: correcao.codigo, ok: false, etapa: 'interrompida', agora: agora() });
      presas.push({ codigo: correcao.codigo, tenant: correcao.tenant, workflows: correcao.workflows || [] });
    }
  }, travaArquivo ? { travaArquivo } : {});

  for (const presa of presas) {
    const texto = formatarAvisoFn('publicacao_interrompida', presa);
    await whatsapp.enviarTexto(grupoJid, ocultarSegredos(texto, segredos));
  }
  return presas.map((presa) => presa.codigo);
}

// Ajuste interrompido por queda ou reinício: a correção volta a pendente e o grupo fica sabendo.
async function recuperarAjustesInterrompidos({
  estadoArquivo,
  travaArquivo,
  grupoJid,
  whatsapp,
  estadoMod = require('./lib/estado.cjs'),
  formatarAvisoFn = require('./lib/relatorio.cjs').formatarAviso,
} = {}) {
  let liberadas = [];
  await estadoMod.atualizarEstado(estadoArquivo, (estado) => {
    liberadas = estadoMod.liberarAjustesInterrompidos(estado);
  }, travaArquivo ? { travaArquivo } : {});
  if (liberadas.length > 0) {
    await whatsapp.enviarTexto(grupoJid, formatarAvisoFn('ajuste_interrompido', { codigos: liberadas }));
  }
  return liberadas;
}

function exigirEnv(env, nome) {
  const valor = env[nome];
  if (typeof valor !== 'string' || !valor.trim()) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${nome}`);
  }
  return valor.trim();
}

function carregarConfiguracaoPublicador(env = process.env) {
  const token = exigirEnv(env, 'NORIA_VIGIA_WEBHOOK_TOKEN');
  const grupoJid = exigirEnv(env, 'NORIA_VIGIA_GRUPO_JID');
  // Aceita `Nome:número` e o formato antigo, só com o número.
  const autorizados = lerAutorizados(exigirEnv(env, 'NORIA_VIGIA_AUTORIZADOS'));
  if (autorizados.length === 0) {
    throw new Error('NORIA_VIGIA_AUTORIZADOS não contém nenhum aprovador');
  }
  // JIDs ou LIDs do robô: sem eles, mencionar o robô não abre conversa (responder a ele ainda abre).
  const roboIds = String(env.NORIA_VIGIA_ROBO_IDS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  // Mesma resolução do vigia: os dois processos leem e gravam o mesmo estado, sob as mesmas travas.
  const { repoDir, vigiaHome, estadoArquivo, travaEstadoArquivo, travaGitArquivo } = resolverCaminhos(env);
  const porta = Number.parseInt(env.NORIA_VIGIA_PORTA || '3088', 10);
  const host = (env.NORIA_VIGIA_HOST || '127.0.0.1').trim();

  const n8nBaseUrl = exigirEnv(env, 'N8N_BASE_URL');
  const n8nApiKey = exigirEnv(env, 'N8N_API_KEY');
  const evolutionBaseUrl = exigirEnv(env, 'EVOLUTION_BASE_URL');
  const evolutionApiKey = exigirEnv(env, 'EVOLUTION_API_KEY');
  const evolutionInstancia = exigirEnv(env, 'EVOLUTION_INSTANCE');

  return {
    token,
    grupoJid,
    autorizados,
    roboIds,
    repoDir,
    vigiaHome,
    estadoArquivo,
    travaArquivo: travaEstadoArquivo,
    travaGitArquivo,
    porta: Number.isFinite(porta) ? porta : 3088,
    host,
    n8nBaseUrl,
    n8nApiKey,
    evolutionBaseUrl,
    evolutionApiKey,
    evolutionInstancia,
    segredos: [token, n8nApiKey, evolutionApiKey],
  };
}

// Monta clientes reais e o processador de comandos; usado pelo CLI e pelo servico.cjs.
// `criarConversadorFn(whatsapp)` liga a conversa com a IA; sem ela, as conversas são ignoradas.
function montarProcessadorPadrao(config, env, { criarConversadorFn = null } = {}) {
  const { criarClienteEvolution, comRegistroDeEnvios } = require('./lib/whatsapp.cjs');
  const estado = require('./lib/estado.cjs');
  const aoLog = (msg) => console.log(ocultarSegredos(msg, config.segredos));
  const whatsapp = comRegistroDeEnvios(
    criarClienteEvolution({
      baseUrl: config.evolutionBaseUrl,
      chave: config.evolutionApiKey,
      instancia: config.evolutionInstancia,
    }),
    (envio) => estado.atualizarEstado(
      config.estadoArquivo,
      (e) => estado.registrarMensagemRobo(e, { ...envio, agora: new Date() }),
      config.travaArquivo ? { travaArquivo: config.travaArquivo } : {},
    ),
    aoLog,
  );
  const conversador = typeof criarConversadorFn === 'function' ? criarConversadorFn(whatsapp) : null;
  const n8n = criarClienteN8nPublicacao({
    baseUrl: config.n8nBaseUrl,
    chave: config.n8nApiKey,
  });
  // Executor síncrono de git (gravarMarca), sob a mesma trava do git que o vigia usa.
  const gitSync = (args) => comTravaGitSync(config.travaGitArquivo, () =>
    execFileSync('git', args, { cwd: config.repoDir, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));

  const aoComando = criarProcessadorComandos({
    estadoArquivo: config.estadoArquivo,
    travaArquivo: config.travaArquivo,
    grupoJid: config.grupoJid,
    autorizados: config.autorizados,
    roboIds: config.roboIds,
    conversador,
    whatsapp,
    aoLog,
    segredos: config.segredos,
    depsPublicacao: {
      n8n,
      git: gitSync,
      repoDir: config.repoDir,
      backupDir: path.join(config.vigiaHome, 'backups'),
      travaGitArquivo: config.travaGitArquivo,
      env,
    },
  });

  return { whatsapp, aoComando, conversador };
}

function iniciarPublicador(env = process.env) {
  const config = carregarConfiguracaoPublicador(env);
  const { whatsapp, aoComando } = montarProcessadorPadrao(config, env);
  recuperarPublicacoesInterrompidas({
    estadoArquivo: config.estadoArquivo,
    travaArquivo: config.travaArquivo,
    grupoJid: config.grupoJid,
    whatsapp,
    segredos: config.segredos,
  }).catch((erro) => {
    console.error(`[publicador] falha ao recuperar publicações interrompidas: ${ocultarSegredos(erro?.message || String(erro), config.segredos)}`);
  });

  const servidor = criarServidor({
    token: config.token,
    aoComando,
    aoErro: (erro) => {
      const msg = ocultarSegredos(erro?.message || String(erro), config.segredos);
      console.error(`[publicador] erro ao processar comando: ${msg}`);
    },
  });

  servidor.listen(config.porta, config.host, () => {
    console.log(`[publicador] escutando em http://${config.host}:${config.porta}/webhook/[OCULTO]`);
  });

  return servidor;
}

if (require.main === module) {
  try {
    iniciarPublicador(process.env);
  } catch (erro) {
    const msg = ocultarSegredos(erro?.message || String(erro), coletarSegredos(process.env));
    console.error(`[publicador] falha ao iniciar: ${msg}`);
    process.exitCode = 1;
  }
}

module.exports = {
  criarServidor,
  criarProcessadorComandos,
  carregarConfiguracaoPublicador,
  montarProcessadorPadrao,
  recuperarPublicacoesInterrompidas,
  recuperarAjustesInterrompidos,
  iniciarPublicador,
};
