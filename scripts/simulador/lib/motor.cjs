'use strict';
// Carregador comum do motor real (n8n/sources/noria_core.js) e da EXT real, para o simulador por tenant.
// Mesmo método do simulador da Núbia: entram todas as funções e declarações de topo do motor, menos as que o
// simulador substitui (rede, fila, persistência e envio) e as variáveis que o n8n deriva da entrada do nó, que o
// simulador fornece a cada turno. Os blocos de topo que só existem no nó (if/try com return) ficam de fora.

const fs = require('node:fs');
const path = require('node:path');

// Funções do motor substituídas pelo simulador.
const SOBRESCRITAS_PADRAO = Object.freeze(['supabaseGet', 'supabasePost', 'supabasePatch', 'httpJson', 'env', 'commit', 'complete', 'saveEvent',
  'sendChannelMessage', 'queueRpc', 'transcribeTurnAudio', 'usageGate', 'markUsage']);
// Variáveis de topo que o n8n deriva da entrada do nó: o simulador as fornece por turno.
const GLOBAIS_DE_ENTRADA = Object.freeze(['helpers', 'ingressItem', 'inputJson', 'noriaPhase', 'tenantSlug', 'chatId', 'from', 'firstName', 'chat',
  'message', 'update', 'rawText', 'originalTextOrCaption', 'displayMessageText', 'normalized', 'turn', 'tenantBusinessRules']);

const cacheDeFonte = new Map();

// SIM_MOTOR_ARQUIVO (caminho absoluto) simula outro código do motor, como o montado para publicar.
function carregarFonteDoMotor({ raiz, arquivo = process.env.SIM_MOTOR_ARQUIVO || 'n8n/sources/noria_core.js', sobrescritas = SOBRESCRITAS_PADRAO, globaisDeEntrada = GLOBAIS_DE_ENTRADA } = {}) {
  const chave = [raiz, arquivo, sobrescritas.join(','), globaisDeEntrada.join(',')].join('|');
  if (cacheDeFonte.has(chave)) return cacheDeFonte.get(chave);
  const ts = require(path.join(raiz, 'app/node_modules/typescript'));
  const codigo = fs.readFileSync(path.resolve(raiz, arquivo), 'utf8').replace(/\r\n/g, '\n');
  const ast = ts.createSourceFile('motor.js', codigo, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const fora = new Set(sobrescritas);
  const entrada = new Set(globaisDeEntrada);
  const fonte = ast.statements.filter((declaracao) => {
    if (ts.isFunctionDeclaration(declaracao)) return !fora.has(declaracao.name.text);
    if (ts.isVariableStatement(declaracao)) return declaracao.declarationList.declarations.every((d) => !entrada.has(d.name.getText(ast)));
    return false;
  }).map((declaracao) => declaracao.getText(ast)).join('\n');
  cacheDeFonte.set(chave, fonte);
  return fonte;
}

// globais: tudo o que o motor espera receber (sobrescritas e variáveis de entrada). exportacoes: fases devolvidas.
function instanciarMotor(fonte, globais, exportacoes, { exigir = [...SOBRESCRITAS_PADRAO, ...GLOBAIS_DE_ENTRADA] } = {}) {
  const faltando = exigir.filter((nome) => !Object.prototype.hasOwnProperty.call(globais, nome));
  if (faltando.length) throw new Error('SIM_MOTOR_SEM_GLOBAL:' + faltando.join(','));
  for (const nome of exportacoes) {
    if (!new RegExp('^(async )?function ' + nome + '\\(', 'm').test(fonte)) throw new Error('SIM_MOTOR_SEM_FUNCAO:' + nome);
  }
  const nomes = Object.keys(globais);
  // eslint-disable-next-line no-new-func
  return new Function(...nomes, fonte + '\nreturn {' + exportacoes.join(',') + '};')(...nomes.map((nome) => globais[nome]));
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// EXT real como roda no nó Code do n8n ($json, $env, this.helpers.httpRequest), mas só com leitura pela fonte do simulador.
function criarExecutorExt({ codigo, ler, env }) {
  const executar = new AsyncFunction('$json', '$env', codigo);
  const helpers = {
    httpRequest: async ({ url, method = 'GET' }) => {
      if (String(method).toUpperCase() !== 'GET') throw new Error('SIM_EXT_TENTOU_ESCREVER:' + method);
      return ler(url);
    },
  };
  return (entrada) => executar.call({ helpers }, entrada, env);
}

function carregarCodigoExt({ raiz, arquivo }) {
  return fs.readFileSync(path.join(raiz, arquivo), 'utf8');
}

module.exports = { SOBRESCRITAS_PADRAO, GLOBAIS_DE_ENTRADA, carregarFonteDoMotor, instanciarMotor, criarExecutorExt, carregarCodigoExt };
