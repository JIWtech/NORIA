#!/usr/bin/env node
'use strict';
// Simulação de conversa de um tenant com o motor real, a EXT real e o Gemini de verdade, sem WhatsApp e sem gravar nada.
// Plano: docs/operations/plano_simulador_por_tenant.md.
//
// Uso:
//   node scripts/simulador/simular_tenant.cjs --tenant <slug> [cenario ...] [--cenarios arquivo.json] [--sem-atualizar] [--salvar]
//     [--prompt arquivo.txt|proposta.sql] [--review-model modelo] [--modelo modelo] [--raciocinio nivel] [--raciocinio-revisor nivel]
//     [--configuracao proposta.json]
//
// Antes de simular, atualiza a cópia local do que está no ar (só GET, filtrado pelo tenant) em %USERPROFILE%\.noria-simulador.
// Teto por execução: SIM_MAX_CHAMADAS (5), SIM_MAX_MENSAGENS (15), SIM_MAX_TOKENS (80000); para no primeiro 429.
// SIM_SECO=1 confere a montagem sem nenhuma chamada ao Gemini. Uma simulação por vez (a chave é a mesma do atendimento).
//
// Cenários (clients/<slug>/simulador/cenarios.json): { "nome": [turno, ...] }, em que cada turno é uma mensagem ("oi") ou
// um lote de mensagens enviadas juntas (["oi", "tem vaga?"]). Opcional: { "nome": { "historico": [["cliente"|"empresa",
// "texto", horas_atras], ...], "turnos": [...] } } para conversas que retomam um contato antigo. Opcional também:
// "disponibilidade": ["14:00", ...], horários livres FICTÍCIOS devolvidos quando o motor consulta a agenda (sem ela, a
// consulta não roda no simulador e a resposta sai sem horários). E "pedidos": [["Nome Completo", "Serviço", horas], ...],
// pedidos que já aguardavam a equipe, com as horas até o horário marcado (negativo é pedido vencido; só salões).

const fs = require('node:fs');
const path = require('node:path');
const { lerChaveGemini, criarOrcamento, criarClienteGemini, adquirirTrava, lerArgumentos, SimulacaoInterrompida } = require('./lib/nucleo.cjs');
const { atualizarCopiaDoTenant, carregarCopia, diretorioPadrao } = require('./lib/fonte_dados.cjs');
const { criarSessao } = require('./lib/sessao.cjs');
const TENANTS = require('./tenants.cjs');

const raiz = path.join(__dirname, '../..');
const ADAPTADORES = [require('./adaptadores/servicos.cjs'), require('./adaptadores/varejo.cjs'), require('./adaptadores/salon.cjs')];

// Permite apontar a pasta do .env nos testes (NORIA_SIMULADOR_RAIZ) sem alterar a raiz do código.
function resolverArquivoEnv({ env = process.env, raizPadrao = raiz } = {}) {
  const raizEnv = typeof env?.NORIA_SIMULADOR_RAIZ === 'string' && env.NORIA_SIMULADOR_RAIZ.trim()
    ? env.NORIA_SIMULADOR_RAIZ.trim()
    : raizPadrao;
  return path.join(raizEnv, '.env');
}

function valorDoEnv(conteudo, nome) {
  return (new RegExp('^' + nome + '=(.+)$', 'm').exec(conteudo) || [])[1]?.trim().replace(/^["']|["']$/g, '');
}

function lerCenarios(arquivo) {
  const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const cenarios = {};
  for (const [nome, valor] of Object.entries(dados || {})) {
    const turnos = Array.isArray(valor) ? valor : valor?.turnos;
    const historico = Array.isArray(valor) ? [] : (valor?.historico || []);
    const valido = Array.isArray(turnos) && turnos.length > 0
      && turnos.every((t) => typeof t === 'string' || (Array.isArray(t) && t.length > 0 && t.every((m) => typeof m === 'string')));
    const disponibilidade = Array.isArray(valor) ? undefined : valor?.disponibilidade;
    const disponibilidadeValida = disponibilidade === undefined
      || (Array.isArray(disponibilidade) && disponibilidade.every((h) => typeof h === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(h)));
    const pedidos = Array.isArray(valor) ? undefined : valor?.pedidos;
    const pedidosValidos = pedidos === undefined || (Array.isArray(pedidos)
      && pedidos.every((p) => Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' && Number.isFinite(p[2])));
    if (!valido || !disponibilidadeValida || !pedidosValidos) throw new Error('SIM_CENARIO_INVALIDO:' + nome + ' (use { "nome": ["mensagem", ["lote", "de mensagens"]] })');
    cenarios[nome] = { turnos: turnos.map((t) => (Array.isArray(t) ? t : [t])), historico, ...(disponibilidade ? { disponibilidade } : {}),
      ...(pedidos ? { pedidos } : {}) };
  }
  return cenarios;
}

// Pedidos de agendamento que já aguardavam a equipe antes da conversa simulada, só em memória.
function inserirPedidos(sessao, chatId, pedidos = []) {
  for (const [nome, servico, horas] of pedidos) {
    const criado = new Date(Date.now() - 72 * 3600000).toISOString();
    // Minuto cheio, como na agenda real: com segundos, o motor não reconhecia o mesmo pedido.
    const inicio = new Date(Math.round((Date.now() + horas * 3600000) / 60000) * 60000).toISOString();
    sessao.banco.inserir('appointments', { id: 'pedido-' + Math.random().toString(36).slice(2), tenant_id: sessao.tenant.id, channel_type: 'whatsapp',
      external_conversation_id: chatId, status: 'pending_confirmation', title: servico + ' - ' + nome, contact_name: nome, notes: null, ends_at: null,
      starts_at: inicio, created_at: criado, updated_at: criado,
      metadata: { services: [servico], customer_name: nome, recipient_key: nome.toLowerCase(), request_version: 1, request_key: 'turn:anterior' } });
  }
}

// quem: "cliente", "empresa" (resposta da IA) ou "sistema" (registro interno na conversa, ex.: aviso à especialista).
function inserirHistorico(sessao, chatId, historico) {
  for (const [quem, texto, horas] of historico) {
    sessao.banco.inserir('channel_events', { id: 'antigo-' + Math.random().toString(36).slice(2), tenant_id: sessao.tenant.id, tenant_slug: sessao.tenant.slug,
      channel_type: 'whatsapp', external_conversation_id: chatId, direction: quem === 'cliente' ? 'inbound' : 'outbound',
      sender_type: quem === 'cliente' ? 'contact' : quem === 'sistema' ? 'system' : 'assistant', message_text: texto,
      created_at: new Date(Date.now() - horas * 3600000).toISOString() });
  }
}

// --review-model: troca settings.review_model só em memória, sem mudar a cópia em disco nem produção.
function aplicarReviewModel(copia, reviewModel) {
  return aplicarAjustes(copia, { reviewModel });
}

// --review-model, --modelo, --raciocinio e --raciocinio-revisor: trocam settings do tenant só em memória, sem mudar a cópia
// em disco nem produção. Devolve o aviso do cabeçalho do relatório.
function aplicarAjustes(copia, { reviewModel = null, modelo = null, raciocinio = null, raciocinioRevisor = null } = {}) {
  const ajustes = [
    ['review_model', reviewModel, 'REVISOR'], ['ai_model', modelo, 'REDATOR'],
    ['ai_thinking_level', raciocinio, 'RACIOCÍNIO DO REDATOR'], ['review_thinking_level', raciocinioRevisor, 'RACIOCÍNIO DO REVISOR'],
  ].filter(([, valor]) => valor);
  if (!ajustes.length) return '';
  const settings = copia?.tabelas?.tenant_settings?.[0]?.settings;
  if (!settings) throw new Error('SIM_COPIA_SEM_SETTINGS');
  for (const [campo, valor] of ajustes) settings[campo] = valor;
  return ajustes.map(([, valor, rotulo]) => ' | ' + rotulo + ': ' + valor).join('');
}

// JSON Merge Patch (RFC 7386): objetos mesclam por chave, null remove a chave e qualquer outro valor (listas inclusive) troca o anterior.
function mesclarPatch(alvo, patch) {
  const objeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!objeto(patch)) return patch;
  const resultado = objeto(alvo) ? { ...alvo } : {};
  for (const [chave, valor] of Object.entries(patch)) {
    if (valor === null) delete resultado[chave];
    else resultado[chave] = mesclarPatch(resultado[chave], valor);
  }
  return resultado;
}

// --configuracao: mescla em settings do tenant a configuração de uma proposta ainda não aplicada (arquivo JSON no formato
// de JSON Merge Patch), só em memória, sem mudar a cópia em disco nem produção. Devolve o aviso do cabeçalho do relatório.
function aplicarConfiguracao(copia, arquivo) {
  if (!arquivo) return '';
  let patch;
  try { patch = JSON.parse(fs.readFileSync(path.resolve(arquivo), 'utf8')); } catch (erro) {
    throw new Error('SIM_CONFIGURACAO_INVALIDA: ' + path.basename(arquivo) + ' não é JSON válido (' + erro.message + ')');
  }
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('SIM_CONFIGURACAO_INVALIDA: ' + path.basename(arquivo) + ' precisa ser um objeto com as chaves de settings');
  }
  const linha = copia?.tabelas?.tenant_settings?.[0];
  if (!linha?.settings) throw new Error('SIM_COPIA_SEM_SETTINGS');
  linha.settings = mesclarPatch(linha.settings, patch);
  return ' | CONFIGURAÇÃO CANDIDATA: ' + path.basename(arquivo);
}

// --prompt: arquivo de texto com o prompt, ou a própria proposta SQL (o texto entre os marcadores $prompt$), para que o
// prompt testado seja exatamente o da proposta, sem uma cópia à parte.
// Migração que troca trechos do prompt do ar (array v_pairs, pares ['antigo', 'novo'] em texto simples, sem apóstrofo):
// aplica os pares ao prompt atual da cópia e exige que cada trecho antigo apareça uma única vez, como o banco (DRIFT).
function aplicarParesDaMigracao(conteudo, promptAtual) {
  if (typeof promptAtual !== 'string' || !promptAtual) throw new Error('SIM_PROMPT_PAR_SEM_BASE: a migração troca trechos e precisa do prompt atual da cópia');
  const pares = [...conteudo.matchAll(/\[\s*'([^']+)'\s*,\s*'([^']+)'\s*\]/g)].map((m) => [m[1], m[2]]);
  if (!pares.length) throw new Error('SIM_PROMPT_PAR_INVALIDO: v_pairs sem pares');
  return pares.reduce((prompt, [antigo, novo]) => {
    if (prompt.split(antigo).length - 1 !== 1) throw new Error('SIM_PROMPT_PAR_NAO_UNICO: ' + antigo.slice(0, 60));
    return prompt.replace(antigo, () => novo);
  }, promptAtual);
}

function lerPromptCandidato(arquivo, promptAtual = null) {
  const conteudo = fs.readFileSync(path.resolve(arquivo), 'utf8').replace(/\r\n/g, '\n');
  if (!conteudo.includes('$prompt$') && /\bv_pairs\b/.test(conteudo)) return aplicarParesDaMigracao(conteudo, promptAtual);
  if (!conteudo.includes('$prompt$')) {
    // Sem os marcadores nem v_pairs, o SQL inteiro viraria o prompt e o teste sairia inválido sem avisar.
    if (/\.sql$/i.test(arquivo)) throw new Error('SIM_PROMPT_SQL_INVALIDO: ' + path.basename(arquivo) + ' não tem $prompt$ nem v_pairs');
    return conteudo.trim();
  }
  const trecho = /\$prompt\$([\s\S]*?)\$prompt\$/.exec(conteudo);
  if (!trecho) throw new Error('SIM_PROMPT_SQL_INVALIDO: marcadores $prompt$ sem par em ' + path.basename(arquivo));
  return trecho[1].trim();
}

async function principal() {
  const args = lerArgumentos();
  const tenant = TENANTS[args.tenant];
  if (!tenant) throw new Error('SIM_TENANT_SEM_SIMULADOR:' + args.tenant + ' (disponíveis: ' + Object.keys(TENANTS).join(', ') + ')');
  const saida = [];
  const escrever = (linha = '') => { console.log(linha); saida.push(linha); };
  const dir = diretorioPadrao();
  const liberar = adquirirTrava({ dir });
  const orcamento = criarOrcamento();
  let sessao = null;
  try {
    const arquivoEnv = resolverArquivoEnv();
    if (!args.semAtualizar) {
      // Sem --sem-atualizar, o .env continua obrigatório para ler as credenciais do Supabase.
      const conteudoEnv = fs.existsSync(arquivoEnv) ? fs.readFileSync(arquivoEnv, 'utf8') : '';
      const supabaseUrl = valorDoEnv(conteudoEnv, 'SUPABASE_URL');
      const chaveServico = valorDoEnv(conteudoEnv, 'SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !chaveServico) throw new Error('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente no .env (ou use --sem-atualizar)');
      await atualizarCopiaDoTenant({ slug: args.tenant, supabaseUrl, chaveServico, dir });
    }
    const copia = carregarCopia({ slug: args.tenant, dir });
    // --prompt: testa um system_prompt candidato só em memória, sem mudar a cópia nem produção.
    let avisoPrompt = '';
    if (args.prompt) {
      const settings = copia.tabelas.tenant_settings?.[0]?.settings;
      if (!settings) throw new Error('SIM_COPIA_SEM_SETTINGS');
      settings.system_prompt = lerPromptCandidato(args.prompt, settings.system_prompt);
      avisoPrompt = ' | PROMPT CANDIDATO: ' + path.basename(args.prompt);
    }
    const avisoRevisor = aplicarAjustes(copia, args) + aplicarConfiguracao(copia, args.configuracao);
    const geminiHttp = criarClienteGemini({ chave: lerChaveGemini({ arquivoEnv }), orcamento });
    sessao = criarSessao({ raiz, copia, geminiHttp, gravaveis: ADAPTADORES.flatMap((a) => a.GRAVAVEIS || []) });

    const pasta = tenant.pasta || args.tenant;
    const arquivoCenarios = args.cenariosArquivo ? path.resolve(args.cenariosArquivo) : path.join(raiz, 'clients', pasta, 'simulador', 'cenarios.json');
    const todos = lerCenarios(arquivoCenarios);
    const nomes = args.nomes.length ? args.nomes : Object.keys(todos);
    const desconhecidos = nomes.filter((nome) => !todos[nome]);
    if (desconhecidos.length) throw new Error('SIM_CENARIO_DESCONHECIDO:' + desconhecidos.join(','));

    escrever('Simulação ' + args.tenant + ' | cópia de ' + copia.atualizado_em + ' (' + copia.idade_minutos + ' min)' + avisoPrompt + avisoRevisor
      + (process.env.SIM_SECO === '1' ? ' | MODO SECO, sem Gemini' : ''));
    escrever('Teto: ' + orcamento.tetos.chamadas + ' chamadas, ' + orcamento.tetos.mensagens + ' turnos, ' + orcamento.tetos.tokens + ' tokens. Cenários: ' + nomes.join(', '));

    for (const [i, nome] of nomes.entries()) {
      const chatId = '5500' + String(90000000 + i) + '@s.whatsapp.net';
      const cenario = todos[nome];
      inserirHistorico(sessao, chatId, cenario.historico);
      inserirPedidos(sessao, chatId, cenario.pedidos);
      escrever('\n==================== ' + nome + ' ====================');
      if (cenario.historico.length) escrever('  [histórico anterior] ' + cenario.historico.length + ' mensagens');
      for (const textos of cenario.turnos) {
        const rota = await sessao.rotear(chatId);
        const adaptador = ADAPTADORES.find((a) => (a.aceita ? a.aceita(rota) : a.rotas.includes(rota.noria_pipeline)));
        if (!adaptador) throw new Error('SIM_ROTA_SEM_ADAPTADOR:' + (rota.noria_pipeline || rota.noria_router) + ' (ainda não simulada)');
        const seco = process.env.SIM_SECO === '1';
        if (!seco && !orcamento.cabeTurno({ minimoChamadas: adaptador.minimoChamadasPorTurno })) {
          escrever('\n[TETO DE GASTO] ' + JSON.stringify(orcamento.resumo()) + '. Cenários e turnos restantes não foram rodados.');
          return { saida, orcamento, sessao };
        }
        orcamento.registrarTurno();
        try {
          const resultado = await adaptador.rodarTurno({ sessao, rota, arquivoExt: tenant.ext, chatId, textos, disponibilidade: cenario.disponibilidade });
          for (const linha of adaptador.relatorio(textos, resultado, sessao)) escrever(linha);
        } catch (erro) {
          if (erro instanceof SimulacaoInterrompida) throw erro;
          escrever('CLIENTE: ' + textos.join(' | '));
          escrever('  [ERRO] ' + String(erro?.stack || erro).slice(0, 700));
        }
        if (geminiHttp.interrompida()) throw new SimulacaoInterrompida('SIM_GEMINI_429', 'Gemini respondeu 429 durante o turno.');
      }
    }
    return { saida, orcamento, sessao };
  } finally {
    liberar();
    // Gravações e funções do banco que o motor tentou e o simulador bloqueou (nada chegou a produção).
    const bloqueadas = [...new Set(sessao ? sessao.banco.bloqueadas() : [])];
    const resumo = orcamento.resumo();
    escrever('\n==================== gasto ====================');
    for (const [modelo, uso] of Object.entries(resumo.por_modelo)) escrever(modelo + ': ' + uso.chamadas + ' chamadas, entrada ' + uso.entrada + ', saída (inclui raciocínio) ' + uso.saida);
    escrever('Total: ' + resumo.chamadas + ' chamadas, ' + resumo.tokens + ' tokens, ' + resumo.turnos + ' turnos.');
    if (bloqueadas.length) escrever('[bloqueadas] ' + bloqueadas.join(', '));
    if (args.salvar) {
      const destino = path.join(raiz, 'clients', TENANTS[args.tenant]?.pasta || args.tenant, 'simulador', 'relatorios');
      fs.mkdirSync(destino, { recursive: true });
      fs.writeFileSync(path.join(destino, new Date().toISOString().replace(/[:.]/g, '-') + '.txt'), saida.join('\n'));
    }
  }
}

if (require.main === module) {
  principal().catch((erro) => {
    if (erro instanceof SimulacaoInterrompida) { console.log('\n[SIMULAÇÃO INTERROMPIDA] ' + erro.message); process.exit(2); }
    console.error('[ERRO] ' + (erro?.message || erro));
    process.exit(1);
  });
}

module.exports = { lerCenarios, aplicarReviewModel, aplicarAjustes, aplicarConfiguracao, lerPromptCandidato, resolverArquivoEnv, principal };
