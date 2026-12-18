'use strict';
// Serviço Node único para o Easypanel: sobe o publicador HTTP e agenda a checagem do vigia a cada 45 min.

const path = require('node:path');
const {
  criarServidor,
  carregarConfiguracaoPublicador,
  montarProcessadorPadrao: montarProcessadorPublicador,
  recuperarPublicacoesInterrompidas,
  recuperarAjustesInterrompidos,
  recuperarConversasInterrompidas,
} = require('./publicador.cjs');
const { executarCli, montarDependenciasConversa } = require('./vigia.cjs');
const { ocultarSegredos, coletarSegredos } = require('./lib/sanitizar.cjs');
const { criarLimitesClaude } = require('./lib/limites_claude.cjs');
const { criarConversador } = require('./lib/conversa.cjs');
const { resolverCaminhos } = require('./lib/caminhos.cjs');
const { limparTravasAntigas } = require('./lib/trava.cjs');
const { formatarAviso } = require('./lib/avisos.cjs');
const { carregarEstado, custoDoDia } = require('./lib/estado.cjs');
const { TETO_DIA_PADRAO_USD } = require('./lib/checagem.cjs');
const { lerJanelaSilencio, emSilencio, descreverJanela } = require('./lib/silencio.cjs');
const { lerUsuarioIsolado, prepararPermissoesIsoladas } = require('./lib/usuario_isolado.cjs');

const PORTA_PADRAO = 8787;
const HOST_PADRAO = '0.0.0.0';
const ATRASO_INICIAL_MS = 60 * 1000;
const INTERVALO_CHECAGEM_MS = 45 * 60 * 1000;
const FALHAS_PARA_AVISAR = 3;
const RODADAS_POR_DIA = (24 * 60 * 60 * 1000) / INTERVALO_CHECAGEM_MS;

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
  // Rodadas seguidas sem conseguir olhar os erros: alguém precisa saber.
  aoFalhaPersistente = () => {},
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
  let falhasSeguidas = 0;

  // Contagem em memória de propósito: funciona mesmo com o arquivo de estado ilegível.
  function contarRodada(falhou) {
    falhasSeguidas = falhou ? falhasSeguidas + 1 : 0;
    const alem = falhasSeguidas - FALHAS_PARA_AVISAR;
    if (alem >= 0 && alem % RODADAS_POR_DIA === 0) aoFalhaPersistente();
  }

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
        contarRodada(resumo?.pulada === true);
      })
      .catch((erro) => {
        aoErro(erro);
        contarRodada(true);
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

// Semáforo e reservas de custo compartilhados pela checagem e pela conversa (mesmo processo).
function criarLimitesDoServico(envEfetivo) {
  const { estadoArquivo } = resolverCaminhos(envEfetivo);
  const lerNumero = (nome, padrao) => {
    const valor = Number(envEfetivo[nome]);
    return Number.isFinite(valor) && valor > 0 ? valor : padrao;
  };
  return criarLimitesClaude({
    maxProcessos: Math.trunc(lerNumero('NORIA_VIGIA_MAX_CLAUDE', 2)) || 2,
    tetoDiaUsd: lerNumero('NORIA_VIGIA_TETO_DIA_USD', TETO_DIA_PADRAO_USD),
    // No teste real, chamadas com teto de US$ 0,60 custaram US$ 0,99: reserva o dobro.
    margem: 2,
    lerCustoDoDia: () => {
      try {
        return custoDoDia(carregarEstado(estadoArquivo), new Date());
      } catch {
        return 0;
      }
    },
  });
}

// Uma etapa da recuperação que falha vai para o log e não impede as seguintes.
async function tentarRecuperar(etapa, fn, { aoErro, segredos }) {
  try {
    return await fn();
  } catch (erro) {
    aoErro(`[servico] falha ao recuperar ${etapa}: ${ocultarSegredos(erro?.message || String(erro), segredos)}`);
    return [];
  }
}

function montarProcessadorPadrao(envEfetivo, { limites, aoErro } = {}) {
  const config = carregarConfiguracaoPublicador(envEfetivo);
  let conversador = null;
  const { whatsapp, aoComando, completarIdsRobo } = montarProcessadorPublicador(config, envEfetivo, {
    criarConversadorFn: (cliente) => {
      conversador = criarConversador(montarDependenciasConversa(envEfetivo, { limites, whatsapp: cliente }));
      return conversador;
    },
  });
  // O que uma queda anterior interrompeu: libera e avisa o grupo antes de aceitar comandos.
  const recuperar = async () => {
    const { travaArquivo, travaEstadoArquivo, travaGitArquivo } = resolverCaminhos(envEfetivo);
    const opcoes = {
      estadoArquivo: config.estadoArquivo,
      travaArquivo: config.travaArquivo,
      grupoJid: config.grupoJid,
      whatsapp,
      segredos: config.segredos,
    };
    const tentar = (etapa, fn) => tentarRecuperar(etapa, fn, { aoErro, segredos: config.segredos });
    for (const trava of [travaEstadoArquivo, travaArquivo, travaGitArquivo]) {
      await tentar('trava antiga', () => limparTravasAntigas([trava]));
    }
    const publicacoes = await tentar('publicações', () => recuperarPublicacoesInterrompidas(opcoes));
    const ajustes = await tentar('ajustes', () => recuperarAjustesInterrompidos(opcoes));
    await tentar('conversas', () => recuperarConversasInterrompidas(opcoes));
    await completarIdsRobo();
    return [...publicacoes, ...ajustes];
  };
  const avisarParado = () => whatsapp.enviarTexto(config.grupoJid, formatarAviso('vigia_parado'));
  return {
    token: config.token, aoComando, segredos: config.segredos, recuperar, conversador, avisarParado, completarIdsRobo,
  };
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
  executarCliImpl = executarCli,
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
  agora = () => new Date(),
  prepararPermissoesImpl = prepararPermissoesIsoladas,
} = {}) {
  const envEfetivo = normalizarAmbienteServico(env);
  const janelaSilencio = lerJanelaSilencio(envEfetivo);
  const segredos = coletarSegredos(envEfetivo);

  // Claude em outro usuário: antes de tudo, estado só do vigia e pastas de trabalho do grupo.
  if (lerUsuarioIsolado(envEfetivo)) {
    const { vigiaHome, repoDir, worktreesDir, pacotesDir } = resolverCaminhos(envEfetivo);
    const simuladorDir = typeof envEfetivo.NORIA_SIMULADOR_DIR === 'string' ? envEfetivo.NORIA_SIMULADOR_DIR.trim() : '';
    try {
      prepararPermissoesImpl({
        vigiaHome,
        repoDir,
        // Raiz do pacote do serviço (/opt/noria na imagem).
        codigoDir: path.resolve(__dirname, '..', '..'),
        pastasSoLeitura: [worktreesDir, pacotesDir],
        pastasCompartilhadas: [simuladorDir],
      });
    } catch (erro) {
      aoErro(`[servico] não consegui preparar as permissões do investigador: ${erro && erro.message}`);
    }
  }

  if (typeof envEfetivo.ANTHROPIC_API_KEY === 'string' && envEfetivo.ANTHROPIC_API_KEY.trim()) {
    aoErro(
      '[servico] AVISO: ANTHROPIC_API_KEY detectada no ambiente; remova-a para que o investigador use CLAUDE_CODE_OAUTH_TOKEN.',
    );
  }

  const portaFinal = porta !== undefined ? porta : lerPorta(envEfetivo);
  const hostFinal = host !== undefined ? host : lerHost(envEfetivo);

  const limites = criarLimitesDoServico(envEfetivo);

  let token;
  let aoComando;
  let recuperar = null;
  let conversador = null;
  let avisarParado = null;
  let completarIdsRobo = async () => {};
  if (typeof criarProcessadorImpl === 'function') {
    const resultadoProc = criarProcessadorImpl(envEfetivo, { limites });
    if (typeof resultadoProc === 'function') {
      aoComando = resultadoProc;
      token = envEfetivo.NORIA_VIGIA_WEBHOOK_TOKEN;
    } else {
      aoComando = resultadoProc?.aoComando;
      token = resultadoProc?.token || envEfetivo.NORIA_VIGIA_WEBHOOK_TOKEN;
      recuperar = resultadoProc?.recuperar || null;
      conversador = resultadoProc?.conversador || null;
      avisarParado = resultadoProc?.avisarParado || null;
    }
  } else {
    const padrao = montarProcessadorPadrao(envEfetivo, { limites, aoErro });
    token = padrao.token;
    aoComando = padrao.aoComando;
    recuperar = padrao.recuperar;
    conversador = padrao.conversador;
    avisarParado = padrao.avisarParado;
    completarIdsRobo = padrao.completarIdsRobo;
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

  const checagemFn = executarChecagemImpl || (() => executarCliImpl(envEfetivo, { limites }));
  // De madrugada a rodada não roda: nada de caso ou aviso automático. A primeira rodada depois
  // da janela pega o que aconteceu à noite, porque o ponto de controle não avança.
  let avisouSilencio = false;
  const checagemForaDoSilencio = () => {
    if (emSilencio(agora(), janelaSilencio)) {
      if (!avisouSilencio) aoLog(`[vigia] horário de silêncio (${descreverJanela(janelaSilencio)}): checagens pausadas até o fim da janela.`);
      avisouSilencio = true;
      return Promise.resolve(null);
    }
    avisouSilencio = false;
    // Se a Evolution não respondeu na subida, o ID do robô ainda falta: tenta de novo antes de cada rodada.
    return completarIdsRobo().then(checagemFn);
  };
  const agendador = criarAgendador({
    executarChecagem: checagemForaDoSilencio,
    atrasoInicialMs,
    intervaloMs,
    setTimeoutImpl,
    clearTimeoutImpl,
    aoLog,
    aoErro: (erro) => {
      const msg = ocultarSegredos(erro?.message || String(erro), segredos);
      aoErro(`[vigia] erro na checagem agendada: ${msg}`);
    },
    aoFalhaPersistente: () => {
      if (typeof avisarParado !== 'function') return;
      Promise.resolve()
        .then(avisarParado)
        .catch((erro) => aoErro(`[vigia] não consegui avisar que estou parado: ${ocultarSegredos(erro?.message || String(erro), segredos)}`));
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
    // A conversa também roda depois do 202: espera as execuções do claude terminarem.
    const aguardarConversa = () => (conversador && typeof conversador.aguardarOcioso === 'function'
      ? conversador.aguardarOcioso()
      : undefined);
    promessaDesligar = Promise.all([
      fecharServidor(servidor).then(drenarFila).then(aguardarConversa),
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
