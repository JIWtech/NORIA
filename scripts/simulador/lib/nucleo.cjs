'use strict';
// Núcleo do simulador por tenant (docs/operations/plano_simulador_por_tenant.md).
// Chave do Gemini só no processo, teto de gasto, parada no 429, modo seco, rede fechada e uma simulação por vez.
// Extraído dos simuladores da Joyeria e da Núbia (clients/*/simulador/simular_conversa.cjs), sem mudar as regras.

const fs = require('node:fs');
const path = require('node:path');

const TETOS_PADRAO = Object.freeze({ chamadas: 5, mensagens: 15, tokens: 80000 });
const HOST_GEMINI = 'generativelanguage.googleapis.com';
// Só a geração de conteúdo: listagem de modelos, upload de arquivos e afins ficam fora.
const CAMINHO_GEMINI = /^\/v1(?:beta)?\/models\/[A-Za-z0-9._-]+:generateContent$/;

class SimulacaoInterrompida extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'SimulacaoInterrompida';
    this.code = code;
  }
}

// Lê GEMINI_API_KEY do .env se existir; senão usa o ambiente. O valor nunca é impresso nem devolvido em mensagem de erro.
function lerChaveGemini({ arquivoEnv, env = process.env } = {}) {
  if (arquivoEnv && fs.existsSync(arquivoEnv)) {
    const conteudo = fs.readFileSync(arquivoEnv, 'utf8');
    const valor = (/^GEMINI_API_KEY=(.+)$/m.exec(conteudo) || [])[1]?.trim().replace(/^["']|["']$/g, '');
    if (!valor) throw new Error('GEMINI_API_KEY ausente no .env');
    return valor;
  }
  const doAmbiente = typeof env?.GEMINI_API_KEY === 'string' ? env.GEMINI_API_KEY.trim() : '';
  if (!doAmbiente) throw new Error('GEMINI_API_KEY ausente no .env e no ambiente');
  return doAmbiente;
}

function tetoPositivo(valor, padrao) {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero > 0 ? Math.floor(numero) : padrao;
}

// Teto por execução. Para rodar mais, é preciso pedir explicitamente: SIM_MAX_CHAMADAS, SIM_MAX_MENSAGENS e SIM_MAX_TOKENS.
function criarOrcamento({ env = process.env } = {}) {
  const tetos = {
    chamadas: tetoPositivo(env.SIM_MAX_CHAMADAS, TETOS_PADRAO.chamadas),
    mensagens: tetoPositivo(env.SIM_MAX_MENSAGENS, TETOS_PADRAO.mensagens),
    tokens: tetoPositivo(env.SIM_MAX_TOKENS, TETOS_PADRAO.tokens),
  };
  const uso = {};
  let turnos = 0;
  const chamadas = () => Object.values(uso).reduce((soma, u) => soma + u.chamadas, 0);
  const tokens = () => Object.values(uso).reduce((soma, u) => soma + u.entrada + u.saida, 0);
  return {
    tetos,
    registrarUso(modelo, metadata = {}) {
      const acumulado = (uso[modelo] ||= { chamadas: 0, entrada: 0, saida: 0 });
      acumulado.chamadas += 1;
      acumulado.entrada += metadata.promptTokenCount || 0;
      acumulado.saida += (metadata.candidatesTokenCount || 0) + (metadata.thoughtsTokenCount || 0);
    },
    registrarTurno() { turnos += 1; },
    chamadas,
    tokens,
    turnos: () => turnos,
    porModelo: () => JSON.parse(JSON.stringify(uso)),
    podeChamar: () => chamadas() < tetos.chamadas,
    // Um turno gasta várias chamadas (interpretação, redação, auditoria): não começa um que seria cortado no meio.
    cabeTurno({ minimoChamadas = 3 } = {}) {
      return turnos < tetos.mensagens && tokens() < tetos.tokens && tetos.chamadas - chamadas() >= minimoChamadas;
    },
    resumo() {
      return { tetos, turnos, chamadas: chamadas(), tokens: tokens(), por_modelo: JSON.parse(JSON.stringify(uso)) };
    },
  };
}

function exigirUrlGemini(url) {
  let alvo;
  try { alvo = new URL(url); } catch { throw new Error('SIM_HOST_NAO_PERMITIDO'); }
  if (alvo.protocol !== 'https:' || alvo.hostname !== HOST_GEMINI || !CAMINHO_GEMINI.test(alvo.pathname)) {
    throw new Error('SIM_HOST_NAO_PERMITIDO:' + alvo.hostname + alvo.pathname);
  }
  return alvo;
}

// Substitui o httpJson do motor: só o generateContent do Gemini sai do processo.
function criarClienteGemini({ chave, orcamento, env = process.env, fetchImpl = fetch, timeoutMs = 90000 }) {
  const esconder = (texto) => String(texto || '').split(chave).join('[chave]');
  // Depois do primeiro 429, nenhuma chamada sai: o motor captura erros do Gemini para cair em respostas de reserva e
  // tentaria de novo, gastando numa chave que já está no limite.
  let interrupcao = null;
  async function httpJson(method, url, headers = {}, body, options = {}) {
    if (interrupcao) throw interrupcao;
    const alvo = exigirUrlGemini(url);
    // SIM_SECO=1: confere a montagem das fases sem gastar nenhuma chamada.
    if (env.SIM_SECO === '1') throw new Error('SIM_SECO_SEM_GEMINI');
    if (!orcamento.podeChamar()) throw new Error('SIM_TETO_DE_CHAMADAS_ATINGIDO:' + orcamento.tetos.chamadas);
    const pedido = Number(options?.timeout);
    const limiteMs = Number.isFinite(pedido) && pedido > 0 ? Math.min(timeoutMs, Math.max(1, Math.floor(pedido))) : timeoutMs;
    const ac = new AbortController();
    const erroTimeout = () => Object.assign(new Error('timeout of ' + limiteMs + 'ms exceeded'), { code: 'ECONNABORTED' });
    let timer;
    const resposta = await new Promise((resolve, reject) => {
      timer = setTimeout(() => { ac.abort(); reject(erroTimeout()); }, limiteMs);
      Promise.resolve()
        .then(() => fetchImpl(alvo.toString(), {
          method, headers: { ...headers, 'x-goog-api-key': chave }, body: JSON.stringify(body), signal: ac.signal,
        }))
        .then(async (res) => ({ res, texto: await res.text() }))
        .then(resolve, (err) => reject(ac.signal.aborted ? erroTimeout() : err));
    }).finally(() => clearTimeout(timer));
    const { res, texto } = resposta;
    if (res.status === 429) {
      interrupcao = new SimulacaoInterrompida('SIM_GEMINI_429',
        'Gemini respondeu 429 (limite de uso ou teto de gasto). A simulação parou; o atendimento dos clientes usa a mesma chave.');
      throw interrupcao;
    }
    if (!res.ok) {
      throw Object.assign(new Error('GEMINI_HTTP_' + res.status + ': ' + esconder(texto).slice(0, 200)), { statusCode: res.status });
    }
    const json = JSON.parse(texto);
    const modelo = (/\/models\/([^:]+):/.exec(alvo.pathname) || [])[1] || '?';
    orcamento.registrarUso(modelo, json.usageMetadata || {});
    // SIM_TRACE=1: mostra o texto devolvido por cada chamada (rascunho, veredito do revisor, checagens) para diagnosticar laços.
    if (env.SIM_TRACE === '1') {
      const partes = (json.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
      process.stderr.write('  [trace] ' + modelo + ' | ' + esconder(partes).replace(/\s+/g, ' ').slice(0, 700) + '\n');
    }
    return json;
  }
  // O orquestrador confere depois de cada turno, porque o motor pode ter engolido o erro.
  httpJson.interrompida = () => Boolean(interrupcao);
  return httpJson;
}

function processoVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (erro) { return erro.code === 'EPERM'; }
}

// Uma simulação por vez, inclusive entre tenants: a chave do Gemini é a mesma do atendimento.
function adquirirTrava({ dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const arquivo = path.join(dir, 'simulacao.trava');
  const registro = JSON.stringify({ pid: process.pid, inicio: new Date().toISOString() });
  try {
    fs.writeFileSync(arquivo, registro, { flag: 'wx' });
  } catch (erro) {
    if (erro.code !== 'EEXIST') throw erro;
    let atual = {};
    try { atual = JSON.parse(fs.readFileSync(arquivo, 'utf8')); } catch { atual = {}; }
    if (processoVivo(atual.pid)) {
      throw new Error('SIM_OUTRA_SIMULACAO_EM_ANDAMENTO: processo ' + atual.pid + ' desde ' + (atual.inicio || '?'));
    }
    // Trava de um processo que já terminou: descarta e tenta de novo uma vez.
    fs.rmSync(arquivo, { force: true });
    fs.writeFileSync(arquivo, registro, { flag: 'wx' });
  }
  return function liberar() {
    try {
      const atual = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
      if (atual.pid === process.pid) fs.rmSync(arquivo, { force: true });
    } catch { /* já liberada */ }
  };
}

const SLUG_VALIDO = /^[a-z0-9_]{2,60}$/;
const MODELO_VALIDO = /^[a-z0-9][a-z0-9.-]*$/;
const NIVEL_RACIOCINIO = /^(minimal|low|medium|high)$/;
// Opções de ajuste em memória: modelo do redator e raciocínio do redator e do revisor (settings do tenant).
const AJUSTES = { '--modelo': 'modelo', '--raciocinio': 'raciocinio', '--raciocinio-revisor': 'raciocinioRevisor' };

function lerArgumentos(argv = process.argv.slice(2)) {
  let tenant = null;
  let cenariosArquivo = null;
  let semAtualizar = false;
  let salvar = false;
  let prompt = null;
  let reviewModel = null;
  let configuracao = null;
  const ajustes = { modelo: null, raciocinio: null, raciocinioRevisor: null };
  const nomes = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    // Ajustes em memória, nas formas "--nome valor" e "--nome=valor"; sem valor fica '' e a validação recusa.
    const nomeOpcao = arg.split('=')[0];
    if (Object.hasOwn(AJUSTES, nomeOpcao)) {
      ajustes[AJUSTES[nomeOpcao]] = arg.includes('=') ? arg.slice(nomeOpcao.length + 1) : (argv[++i] ?? '');
      continue;
    }
    if (arg === '--tenant') tenant = argv[++i];
    else if (arg.startsWith('--tenant=')) tenant = arg.slice('--tenant='.length);
    else if (arg === '--cenarios') cenariosArquivo = argv[++i];
    else if (arg.startsWith('--cenarios=')) cenariosArquivo = arg.slice('--cenarios='.length);
    else if (arg === '--sem-atualizar') semAtualizar = true;
    else if (arg === '--salvar') salvar = true;
    else if (arg === '--prompt') prompt = argv[++i];
    else if (arg.startsWith('--prompt=')) prompt = arg.slice('--prompt='.length);
    else if (arg === '--review-model') reviewModel = argv[++i] ?? '';
    else if (arg.startsWith('--review-model=')) reviewModel = arg.slice('--review-model='.length);
    else if (arg === '--configuracao') configuracao = argv[++i] ?? '';
    else if (arg.startsWith('--configuracao=')) configuracao = arg.slice('--configuracao='.length);
    else if (!arg.startsWith('--')) nomes.push(arg);
  }
  if (configuracao !== null && (!configuracao || configuracao.startsWith('--'))) {
    throw new Error('SIM_CONFIGURACAO_SEM_ARQUIVO: use --configuracao <arquivo.json>');
  }
  if (!tenant) throw new Error('SIM_TENANT_OBRIGATORIO: use --tenant <slug>');
  if (!SLUG_VALIDO.test(tenant)) throw new Error('SIM_TENANT_INVALIDO');
  if (reviewModel !== null && (typeof reviewModel !== 'string' || !MODELO_VALIDO.test(reviewModel))) {
    throw new Error('SIM_REVIEW_MODEL_INVALIDO: use --review-model <modelo>');
  }
  if (ajustes.modelo !== null && !MODELO_VALIDO.test(ajustes.modelo)) throw new Error('SIM_MODELO_INVALIDO: use --modelo <modelo>');
  for (const nivel of [ajustes.raciocinio, ajustes.raciocinioRevisor]) {
    if (nivel !== null && !NIVEL_RACIOCINIO.test(nivel)) throw new Error('SIM_RACIOCINIO_INVALIDO: use minimal, low, medium ou high');
  }
  return { tenant, cenariosArquivo, nomes, semAtualizar, salvar, prompt, reviewModel, ...ajustes, configuracao };
}

module.exports = {
  TETOS_PADRAO, SimulacaoInterrompida, lerChaveGemini, criarOrcamento, criarClienteGemini, exigirUrlGemini, adquirirTrava, lerArgumentos,
};
