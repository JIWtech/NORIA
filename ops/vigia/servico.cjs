'use strict';
// Serviço Node único para o Easypanel: sobe o publicador HTTP e agenda a checagem do vigia a cada 45 min.

const {
  criarServidor,
  carregarConfiguracaoPublicador,
  montarProcessadorPadrao: montarProcessadorPublicador,
  recuperarPublicacoesInterrompidas,
} = require('./publicador.cjs');
const { executarCli } = require('./vigia.cjs');
const { ocultarSegredos, coletarSegredos } = require('./lib/sanitizar.cjs');

const PORTA_PADRAO = 8787;
const HOST_PADRAO = '0.0.0.0';
const ATRASO_INICIAL_MS = 60 * 1000;
const INTERVALO_CHECAGEM_MS = 45 * 60 * 1000;

// Propaga NORIA_VIGIA_REPO para NORIA_VIGIA_REPO_DIR sem sobrescrever configuração explícita.
function normalizarAmbienteServico(env = {}) {
  const copia = { ...env };
  const repo = typeof copia.NORIA_VIGIA_REPO === 'string' ? copia.NORIA_VIGIA_REPO.trim() : '';
  const repoDir = typeof copia.NORIA_VIGIA_REPO_DIR === 'string' ? copia.NORIA_VIGIA_REPO_DIR.trim() : '';

  if (repo && !repoDir) {
    copia.NORIA_VIGIA_REPO_DIR = repo;
  } else if (repoDir && !repo) {
    copia.NORIA_VIGIA_REPO = repoDir;
  }
  return copia;
}

function lerPorta(env = {}) {
  const bruto = env.NORIA_VIGIA_PORTA;
  if (bruto === undefined || bruto === null || String(bruto).trim() === '') {
    return PORTA_PADRAO;
  }
  const texto = String(bruto).trim();
  if (!/^\d+$/.test(texto)) {
    throw new Error('Variável de ambiente inválida (esperado porta numérica): NORIA_VIGIA_PORTA');
  }
  const porta = Number.parseInt(texto, 10);
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) {
    throw new Error('Variável de ambiente inválida (esperado porta entre 1 e 65535): NORIA_VIGIA_PORTA');
  }
  return porta;
}

function lerHost(env = {}) {
  const bruto = env.NORIA_VIGIA_HOST;
  if (typeof bruto !== 'string' || !bruto.trim()) {
    return HOST_PADRAO;
  }
  return bruto.trim();
}

// Agenda execuções com setTimeout encadeado: nunca sobrepõe rodadas e suporta encerramento limpo.
function criarAgendador({
  executarChecagem,
  atrasoInicialMs = ATRASO_INICIAL_MS,
  intervaloMs = INTERVALO_CHECAGEM_MS,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  aoLog = (msg) => console.log(msg),
  aoErro = (erro) => console.error(erro),
} = {}) {
  if (typeof executarChecagem !== 'function') {
    throw new Error('executarChecagem deve ser uma função');
  }
  if (!Number.isFinite(atrasoInicialMs) || atrasoInicialMs < 0) {
    throw new Error('atrasoInicialMs inválido');
  }
  if (!Number.isFinite(intervaloMs) || intervaloMs <= 0) {
    throw new Error('intervaloMs deve ser um número positivo');
  }

  let iniciado = false;
  let encerrando = false;
  let executando = false;
  let timerId = null;
  let rodadaAtual = null;

  function agendarProxima(atrasoMs) {
    if (encerrando || timerId !== null) return;
    timerId = setTimeoutImpl(() => {
      timerId = null;
      dispararRodada();
    }, atrasoMs);
  }

  function dispararRodada() {
    if (encerrando || executando) return;
    executando = true;
    rodadaAtual = Promise.resolve()
      .then(() => executarChecagem())
      .then((resumo) => {
        if (resumo && typeof resumo === 'object') {
          aoLog(`[servico] checagem concluída: ${JSON.stringify(resumo)}`);
        }
      })
      .catch((erro) => {
        aoErro(erro);
      })
      .finally(() => {
        executando = false;
        rodadaAtual = null;
        if (!encerrando) {
          agendarProxima(intervaloMs);
        }
      });
  }

  function iniciar() {
    if (iniciado || encerrando) return;
    iniciado = true;
    agendarProxima(atrasoInicialMs);
  }

  async function parar() {
    encerrando = true;
    if (timerId !== null) {
      clearTimeoutImpl(timerId);
      timerId = null;
    }
    if (rodadaAtual) {
      await rodadaAtual;
    }
  }

  return {
    iniciar,
    parar,
    estado: () => ({
      ativo: iniciado && !encerrando,
      executando,
      agendado: timerId !== null,
    }),
  };
}

function montarProcessadorPadrao(envEfetivo) {
  const config = carregarConfiguracaoPublicador(envEfetivo);
  const { whatsapp, aoComando } = montarProcessadorPublicador(config, envEfetivo);
  // Publicação interrompida por queda anterior: libera a fila e avisa o grupo antes de aceitar comandos.
  const recuperar = () => recuperarPublicacoesInterrompidas({
    estadoArquivo: config.estadoArquivo,
    travaArquivo: config.travaArquivo,
    grupoJid: config.grupoJid,
    whatsapp,
    segredos: config.segredos,
  });
  return { token: config.token, aoComando, segredos: config.segredos, recuperar };
}

function escutarServidor(servidor, portaFinal, hostFinal) {
  return new Promise((resolve, reject) => {
    let resolvido = false;
    const aoErroListen = (erro) => {
      if (resolvido) return;
      resolvido = true;
      reject(erro);
    };
    if (typeof servidor.once === 'function') {
      servidor.once('error', aoErroListen);
    }
    servidor.listen(portaFinal, hostFinal, () => {
      if (resolvido) return;
      resolvido = true;
      if (typeof servidor.off === 'function') {
        servidor.off('error', aoErroListen);
      }
      resolve();
    });
  });
}

function fecharServidor(servidor) {
  if (!servidor || !servidor.listening) return Promise.resolve();
  return new Promise((resolve) => {
    if (typeof servidor.closeIdleConnections === 'function') {
      servidor.closeIdleConnections();
    }
    servidor.close(() => resolve());
  });
}

// Sobe o servidor do publicador e o agendador de checagens com desligamento limpo em SIGTERM/SIGINT.
async function iniciarServico({
  env = process.env,
  criarServidorImpl = criarServidor,
  criarProcessadorImpl,
  executarChecagemImpl,
  porta,
  host,
  atrasoInicialMs = ATRASO_INICIAL_MS,
  intervaloMs = INTERVALO_CHECAGEM_MS,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
  registrarSinal = (sinal, fn) => process.once(sinal, fn),
  removerSinal = (sinal, fn) => process.off(sinal, fn),
  aoLog = (msg) => console.log(msg),
  aoErro = (msg) => console.error(msg),
} = {}) {
  const envEfetivo = normalizarAmbienteServico(env);
  const segredos = coletarSegredos(envEfetivo);

  if (typeof envEfetivo.ANTHROPIC_API_KEY === 'string' && envEfetivo.ANTHROPIC_API_KEY.trim()) {
    aoErro(
      '[servico] AVISO: ANTHROPIC_API_KEY detectada no ambiente; remova-a para que o investigador use CLAUDE_CODE_OAUTH_TOKEN.',
    );
  }

  const portaFinal = porta !== undefined ? porta : lerPorta(envEfetivo);
  const hostFinal = host !== undefined ? host : lerHost(envEfetivo);

  let token;
  let aoComando;
  let recuperar = null;
  if (typeof criarProcessadorImpl === 'function') {
    const resultadoProc = criarProcessadorImpl(envEfetivo);
    if (typeof resultadoProc === 'function') {
      aoComando = resultadoProc;
      token = envEfetivo.NORIA_VIGIA_WEBHOOK_TOKEN;
    } else {
      aoComando = resultadoProc?.aoComando;
      token = resultadoProc?.token || envEfetivo.NORIA_VIGIA_WEBHOOK_TOKEN;
      recuperar = resultadoProc?.recuperar || null;
    }
  } else {
    const padrao = montarProcessadorPadrao(envEfetivo);
    token = padrao.token;
    aoComando = padrao.aoComando;
    recuperar = padrao.recuperar;
  }

  if (typeof recuperar === 'function') {
    try {
      const presas = await recuperar();
      if (Array.isArray(presas) && presas.length > 0) {
        aoLog(`[servico] publicações interrompidas liberadas: ${presas.join(', ')}`);
      }
    } catch (erro) {
      // Não impede o serviço de subir; o aviso no log basta para a equipe investigar.
      aoErro(`[servico] falha ao recuperar publicações interrompidas: ${ocultarSegredos(erro?.message || String(erro), segredos)}`);
    }
  }

  const servidor = criarServidorImpl({
    token,
    aoComando,
    aoErro: (erro) => {
      const msg = ocultarSegredos(erro?.message || String(erro), segredos);
      aoErro(`[publicador] erro ao processar comando: ${msg}`);
    },
  });

  await escutarServidor(servidor, portaFinal, hostFinal);
  aoLog(`[servico] publicador escutando em http://${hostFinal}:${portaFinal}/webhook/[OCULTO]`);

  const checagemFn = executarChecagemImpl || (() => executarCli(envEfetivo));
  const agendador = criarAgendador({
    executarChecagem: checagemFn,
    atrasoInicialMs,
    intervaloMs,
    setTimeoutImpl,
    clearTimeoutImpl,
    aoLog,
    aoErro: (erro) => {
      const msg = ocultarSegredos(erro?.message || String(erro), segredos);
      aoErro(`[vigia] erro na checagem agendada: ${msg}`);
    },
  });

  agendador.iniciar();

  let promessaDesligar = null;
  const aoSinal = () => desligar();

  function desligar() {
    if (promessaDesligar) return promessaDesligar;
    removerSinal('SIGTERM', aoSinal);
    removerSinal('SIGINT', aoSinal);

    // A publicação roda depois do 202: fechar o servidor não basta, é preciso drenar a fila de comandos.
    const drenarFila = () => (typeof servidor.aguardarFila === 'function' ? servidor.aguardarFila() : undefined);
    promessaDesligar = Promise.all([
      fecharServidor(servidor).then(drenarFila),
      agendador.parar(),
    ]).then(() => {
      aoLog('[servico] encerrado com segurança.');
    });
    return promessaDesligar;
  }

  registrarSinal('SIGTERM', aoSinal);
  registrarSinal('SIGINT', aoSinal);

  return {
    servidor,
    agendador,
    porta: portaFinal,
    host: hostFinal,
    desligar,
  };
}

if (require.main === module) {
  iniciarServico({ env: process.env }).catch((erro) => {
    const segredos = coletarSegredos(process.env);
    const msg = ocultarSegredos(erro?.message || String(erro), segredos);
    console.error(`[servico] falha ao iniciar: ${msg}`);
    process.exitCode = 1;
  });
}

module.exports = {
  PORTA_PADRAO,
  HOST_PADRAO,
  ATRASO_INICIAL_MS,
  INTERVALO_CHECAGEM_MS,
  normalizarAmbienteServico,
  lerPorta,
  lerHost,
  criarAgendador,
  iniciarServico,
};
