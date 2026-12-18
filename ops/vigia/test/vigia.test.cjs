'use strict';
// Testes unitários da checagem do vigia (Tarefa 7 + decisões da rodada R1).

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { executarChecagem, gerarNomeBranch } = require('../lib/checagem.cjs');
const { adquirirTrava } = require('../lib/trava.cjs');
const estadoReal = require('../lib/estado.cjs');
const relatorioReal = require('../lib/relatorio.cjs');
const coletaReal = require('../lib/coleta.cjs');
const fichaTenantReal = require('../lib/ficha_tenant.cjs');
const vigiaModulo = require('../vigia.cjs');

const SHA_BRANCH_TESTE = 'e'.repeat(40);

const dirsCriados = [];

function criarDirTemporario() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-vigia-checagem-'));
  dirsCriados.push(dir);
  return dir;
}

afterEach(() => {
  while (dirsCriados.length > 0) {
    const dir = dirsCriados.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Cria um dublê de estado.cjs aderente às interfaces de R1-A, com histórico de gravações.
function criarDubleEstado(inicial = {}) {
  let disco = {
    pontoControle: null,
    assinaturas: {},
    correcoes: [],
    custosDiarios: {},
    ...structuredClone(inicial),
  };
  let proximoCodigo = 1;
  const chamadas = [];
  let erroNaProximaGravacao = null;

  function chaveDiaUtc(data) {
    const d = data instanceof Date ? data : new Date(data);
    return d.toISOString().slice(0, 10);
  }

  function chaveAssinatura(tenant, assinatura) {
    return `${tenant ?? 'infra'}::${assinatura}`;
  }

  function atualizarEstado(arquivo, fn) {
    chamadas.push({ tipo: 'atualizarEstado', arquivo });
    const rascunho = structuredClone(disco);
    const retorno = fn(rascunho);
    if (erroNaProximaGravacao) {
      const erro = erroNaProximaGravacao;
      erroNaProximaGravacao = null;
      throw erro;
    }
    disco = rascunho;
    return retorno;
  }

  function avaliarAssinatura(est, { tenant, assinatura, ocorrencias, agora }) {
    chamadas.push({ tipo: 'avaliarAssinatura', tenant, assinatura, ocorrencias });
    const chave = chaveAssinatura(tenant, assinatura);
    const atual = est.assinaturas[chave] || {
      tenant,
      assinatura,
      ocorrencias: 0,
      vistaEm: null,
    };
    atual.ocorrencias += ocorrencias;
    est.assinaturas[chave] = atual;

    if (!atual.vistaEm) return { nova: true };
    const diffMs = new Date(agora).getTime() - new Date(atual.vistaEm).getTime();
    return { nova: diffMs >= 24 * 60 * 60 * 1000 };
  }

  function confirmarInvestigada(est, { tenant, assinatura, agora }) {
    chamadas.push({ tipo: 'confirmarInvestigada', tenant, assinatura });
    const chave = chaveAssinatura(tenant, assinatura);
    const atual = est.assinaturas[chave] || {
      tenant,
      assinatura,
      ocorrencias: 0,
      vistaEm: null,
    };
    atual.vistaEm = new Date(agora).toISOString();
    est.assinaturas[chave] = atual;
  }

  function gerarCodigo() {
    const cod = `C${String(proximoCodigo++).padStart(3, '2')}`;
    return cod;
  }

  function criarCorrecao(est, { assinatura, tenant, branch, base, commit, workflows, agora, gerarCodigo: gen }) {
    const codigo = (gen || gerarCodigo)();
    const correcao = {
      codigo,
      assinatura,
      tenant,
      branch,
      base,
      commit,
      workflows: [...workflows],
      criadaEm: new Date(agora).toISOString(),
      status: 'pendente',
    };
    est.correcoes.push(correcao);
    chamadas.push({ tipo: 'criarCorrecao', correcao });
    return correcao;
  }

  function substituirDesatualizada(est, { codigoAntigo, codigoNovo }) {
    chamadas.push({ tipo: 'substituirDesatualizada', codigoAntigo, codigoNovo });
    const alvo = est.correcoes.find((c) => c.codigo === codigoAntigo);
    if (alvo) {
      alvo.status = 'substituida';
      alvo.substituidaPor = codigoNovo || null;
    }
  }

  function registrarCusto(est, { usd, agora }) {
    chamadas.push({ tipo: 'registrarCusto', usd });
    const dia = chaveDiaUtc(agora);
    est.custosDiarios[dia] = Number(((est.custosDiarios[dia] || 0) + usd).toFixed(4));
  }

  function custoDoDia(est, agora) {
    const dia = chaveDiaUtc(agora);
    return est.custosDiarios[dia] || 0;
  }

  return {
    modulo: {
      atualizarEstado,
      avaliarAssinatura,
      confirmarInvestigada,
      criarCorrecao,
      substituirDesatualizada,
      registrarCusto,
      custoDoDia,
      gerarCodigo,
      // Conversas não precisam de dublê: as funções reais só mexem no objeto recebido.
      registrarConversa: estadoReal.registrarConversa,
      vincularMensagemRobo: estadoReal.vincularMensagemRobo,
      listarConversasParaLimpar: estadoReal.listarConversasParaLimpar,
      encerrarConversa: estadoReal.encerrarConversa,
    },
    lerDisco: () => structuredClone(disco),
    falharProximaGravacao: (erro) => {
      erroNaProximaGravacao = erro;
    },
    chamadas,
  };
}

// Dublê de relatorio.cjs aderente a R1-C (inclui aviso teto_diario).
function criarDubleRelatorio() {
  return {
    formatarMensagem({ grupo, relatorio, correcao, custoUsd }) {
      const partes = [`REL:${relatorio.tenant || grupo.tenant}`, `TIPO:${relatorio.tipo}`];
      if (correcao && correcao.codigo) {
        partes.push(`Responda: publicar ${correcao.codigo}  ·  recusar ${correcao.codigo}`);
      }
      if (typeof custoUsd === 'number') {
        partes.push(`USD:${custoUsd.toFixed(2)}`);
      }
      return partes.join(' | ');
    },
    formatarAviso(tipo, dados = {}) {
      return `AVISO:${tipo}:${dados.tenant || ''}:${dados.motivo || ''}:${dados.gastoUsd ?? ''}`;
    },
  };
}

function criarRelatorioValido(parcial = {}) {
  return {
    tenant: 'nb_bronze',
    sintoma: 'Contingência ao agendar.',
    causa: 'Faltou pedir o serviço.',
    detalhe_tecnico: 'noria_core.js: compositor.',
    contexto: 'Pedido de horário; 1 vez.',
    tipo: 'correcao',
    pergunta: null,
    correcao_resumo: 'Ajuste no compositor.',
    arquivos: ['n8n/sources/noria_core.js'],
    testes: '74/74',
    gemini_real: 'aprovado',
    workflows: ['wf_relatorio_informativo'],
    branch: 'vigia/20261211-1405-1',
    precisa_humano: false,
    ...parcial,
  };
}

function criarGrupo(tenant, assinatura, extras = {}) {
  return {
    tenant,
    assinatura,
    ocorrencias: 2,
    exemplos: [
      {
        origem: tenant === null ? 'n8n' : 'evento',
        tenant,
        assinatura,
        quando: '2026-12-11T14:00:00.000Z',
        detalhe: extras.detalhe || { workflowId: extras.workflowId || 'wf_core' },
      },
    ],
    ultimo: new Date('2026-12-11T14:00:00.000Z'),
    ...extras,
  };
}

function criarDepsBase(overrides = {}) {
  const dir = criarDirTemporario();
  const dubleEstado = overrides.dubleEstado || criarDubleEstado();
  const mensagens = [];
  const simuladorChamadas = [];
  const worktreesCriadas = [];
  const worktreesLimpas = [];
  const pacotesCriados = [];
  const investigacoesChamadas = [];
  const diffsChamados = [];
  const agoraFixo = overrides.agora || (() => new Date('2026-12-11T14:05:00.000Z'));

  const deps = {
    estadoArquivo: path.join(dir, 'estado.json'),
    travaArquivo: path.join(dir, 'vigia.lock'),
    supabase: { select: async () => [] },
    n8n: { execucoesComErro: async () => [] },
    whatsapp: {
      enviarTexto: async (grupoJid, texto) => {
        mensagens.push({ grupoJid, texto });
      },
    },
    grupoJid: '120363000000@g.us',
    agora: agoraFixo,
    estado: dubleEstado.modulo,
    relatorio: criarDubleRelatorio(),
    coleta: {
      coletarErros: async () => ({ ocorrencias: [], truncado: false, ateQuando: null }),
      agruparPorAssinatura: (ocorrencias) => ocorrencias,
    },
    marcas: {
      lerMarca: () => 'aaaa1111',
      listarMarcas: () => ({ 'no-ar/wf_core': 'aaaa1111' }),
    },
    atualizarCopiaSimulador: async (tenant) => {
      simuladorChamadas.push(tenant);
    },
    prepararWorktree: async ({ base, branch, tenant }) => {
      worktreesCriadas.push({ base, branch, tenant });
      const worktree = path.join(dir, 'wt', branch.replace(/\//g, '_'));
      return {
        worktree,
        branch,
        base,
        limpar: () => {
          worktreesLimpas.push(worktree);
        },
      };
    },
    prepararPacote: async (dados) => {
      pacotesCriados.push(dados);
      return path.join(dir, `pacote-${pacotesCriados.length}.json`);
    },
    investigador: async (params) => {
      investigacoesChamadas.push(params);
      return {
        ok: true,
        relatorio: criarRelatorioValido({
          tenant: params.tenant || 'infraestrutura',
          branch: params.branch,
        }),
        custoUsd: 1.25,
      };
    },
    calcularWorkflowsAfetados: async (base, branch) => {
      diffsChamados.push({ base, branch });
      return ['wf_core'];
    },
    resolverCommit: async () => SHA_BRANCH_TESTE,
    ...overrides,
  };

  delete deps.dubleEstado;

  return {
    deps,
    dubleEstado,
    mensagens,
    simuladorChamadas,
    worktreesCriadas,
    worktreesLimpas,
    pacotesCriados,
    investigacoesChamadas,
    diffsChamados,
  };
}

describe('checagem do vigia (executarChecagem)', () => {
  it('sem ocorrências não chama o investigador nem envia mensagem e avança ponto de controle', async () => {
    const ctx = criarDepsBase();

    const resultado = await executarChecagem(ctx.deps);

    assert.deepEqual(resultado, { investigados: 0, novos: 0, avisos: 0 });
    assert.equal(ctx.investigacoesChamadas.length, 0);
    assert.equal(ctx.mensagens.length, 0);
    assert.equal(ctx.simuladorChamadas.length, 0);
    assert.equal(ctx.dubleEstado.lerDisco().pontoControle, '2026-12-11T14:05:00.000Z');
  });

  it('3 assinaturas novas investiga só 2 e deixa a terceira para a próxima checagem', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:erro_1');
    const g2 = criarGrupo('clinica_nubia', 'clinica_nubia:erro_2');
    const g3 = criarGrupo('arte_bronze', 'arte_bronze:erro_3');

    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1, g2, g3], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
    });

    const resultado = await executarChecagem(ctx.deps);

    assert.deepEqual(resultado, { investigados: 2, novos: 3, avisos: 0 });
    assert.equal(ctx.investigacoesChamadas.length, 2);
    assert.deepEqual(
      ctx.investigacoesChamadas.map((c) => c.grupo.assinatura),
      ['nb_bronze:erro_1', 'clinica_nubia:erro_2'],
    );

    const estadoFinal = ctx.dubleEstado.lerDisco();
    assert.ok(estadoFinal.assinaturas['nb_bronze::nb_bronze:erro_1'].vistaEm);
    assert.ok(estadoFinal.assinaturas['clinica_nubia::clinica_nubia:erro_2'].vistaEm);
    // A terceira assinatura não foi confirmada como investigada e volta na próxima.
    assert.equal(estadoFinal.assinaturas['arte_bronze::arte_bronze:erro_3'].vistaEm, null);
    assert.equal(ctx.worktreesLimpas.length, 2);
  });

  it('a mensagem do caso recebe cotação, teto do dia, gasto de hoje já com esta análise e uso do plano', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:custo');
    const recebidos = [];
    const relatorio = criarDubleRelatorio();
    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      relatorio: {
        ...relatorio,
        formatarMensagem: (dados) => {
          recebidos.push(dados);
          return relatorio.formatarMensagem(dados);
        },
      },
      investigador: async (params) => ({
        ok: true,
        relatorio: criarRelatorioValido({ tenant: 'nb_bronze', branch: params.branch }),
        custoUsd: 1.25,
        plano: { cincoHoras: 0.77, semana: 0.57 },
      }),
      cotacaoDolar: async () => 5.4,
      tetoDiaUsd: 20,
    });

    await executarChecagem(ctx.deps);

    assert.equal(recebidos.length, 1);
    assert.equal(recebidos[0].custoUsd, 1.25);
    assert.deepEqual(recebidos[0].custo, {
      cotacao: 5.4, tetoDiaUsd: 20, gastoHojeUsd: 1.25, plano: { cincoHoras: 0.77, semana: 0.57 },
    });
  });

  it('segunda checagem com trava ativa sai com investigados 0 sem coletar nem avisar', async () => {
    let coletou = false;
    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => {
          coletou = true;
          return { ocorrencias: [], truncado: false, ateQuando: null };
        },
        agruparPorAssinatura: (oc) => oc,
      },
    });

    const liberarExterna = adquirirTrava(ctx.deps.travaArquivo);
    assert.equal(typeof liberarExterna, 'function');

    try {
      const resultado = await executarChecagem(ctx.deps);
      // `pulada` conta para o aviso de "parado": uma trava presa não pode calar o vigia para sempre.
      assert.deepEqual(resultado, { investigados: 0, novos: 0, avisos: 0, pulada: true });
      assert.equal(coletou, false);
      assert.equal(ctx.mensagens.length, 0);
      assert.equal(ctx.investigacoesChamadas.length, 0);
    } finally {
      liberarExterna();
    }
  });

  it('falha do investigador gera aviso, não confirma assinatura e segue para a próxima', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:falha_1');
    const g2 = criarGrupo('clinica_nubia', 'clinica_nubia:ok_2');

    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1, g2], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async (params) => {
        if (params.tenant === 'nb_bronze') {
          return { ok: false, motivo: 'tempo', detalhe: 'Investigador excedeu o tempo limite.' };
        }
        return {
          ok: true,
          relatorio: criarRelatorioValido({ tenant: params.tenant, branch: params.branch }),
          custoUsd: 1.5,
        };
      },
    });

    const resultado = await executarChecagem(ctx.deps);

    assert.deepEqual(resultado, { investigados: 1, novos: 2, avisos: 1 });
    assert.equal(ctx.mensagens.length, 2);
    assert.match(ctx.mensagens[0].texto, /AVISO:falha_investigador:nb_bronze:tempo/);
    assert.match(ctx.mensagens[1].texto, /REL:clinica_nubia/);

    const estadoFinal = ctx.dubleEstado.lerDisco();
    assert.equal(estadoFinal.assinaturas['nb_bronze::nb_bronze:falha_1'].vistaEm, null);
    assert.ok(estadoFinal.assinaturas['clinica_nubia::clinica_nubia:ok_2'].vistaEm);
  });

  it('ponto de controle só avança depois de salvar no final da checagem', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:erro_pc');
    const dubleEstado = criarDubleEstado({ pontoControle: '2026-12-11T13:20:00.000Z' });
    let pontoDuranteInvestigacao = null;

    const ctx = criarDepsBase({
      dubleEstado,
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async (params) => {
        pontoDuranteInvestigacao = dubleEstado.lerDisco().pontoControle;
        return {
          ok: true,
          relatorio: criarRelatorioValido({ tenant: params.tenant, branch: params.branch }),
          custoUsd: 1.0,
        };
      },
    });

    await executarChecagem(ctx.deps);

    assert.equal(pontoDuranteInvestigacao, '2026-12-11T13:20:00.000Z');
    assert.equal(dubleEstado.lerDisco().pontoControle, '2026-12-11T14:05:00.000Z');

    // Se a gravação final falhar, o ponto de controle no disco não avança.
    const dubleFalha = criarDubleEstado({ pontoControle: '2026-12-11T13:20:00.000Z' });
    const ctxFalha = criarDepsBase({
      dubleEstado: dubleFalha,
      agora: () => new Date('2026-12-11T14:50:00.000Z'),
      coleta: {
        coletarErros: async () => {
          dubleFalha.falharProximaGravacao(new Error('disco cheio'));
          return { ocorrencias: [], truncado: false, ateQuando: null };
        },
        agruparPorAssinatura: (oc) => oc,
      },
    });

    await assert.rejects(() => executarChecagem(ctxFalha.deps), /disco cheio/);
    assert.equal(dubleFalha.lerDisco().pontoControle, '2026-12-11T13:20:00.000Z');
    // A trava foi liberada mesmo após a falha.
    assert.equal(fs.existsSync(ctxFalha.deps.travaArquivo), false);
  });

  it('limite_plano gera aviso limite_plano, não confirma assinatura e interrompe novas investigações', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:e1');
    const g2 = criarGrupo('clinica_nubia', 'clinica_nubia:e2');
    let chamadasInv = 0;

    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1, g2], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async () => {
        chamadasInv += 1;
        return { ok: false, motivo: 'limite_plano', detalhe: 'usage limit reached' };
      },
    });

    const resultado = await executarChecagem(ctx.deps);

    assert.deepEqual(resultado, { investigados: 0, novos: 2, avisos: 1 });
    assert.equal(chamadasInv, 1);
    assert.equal(ctx.mensagens.length, 1);
    assert.match(ctx.mensagens[0].texto, /AVISO:limite_plano/);
    assert.equal(ctx.dubleEstado.lerDisco().assinaturas['nb_bronze::nb_bronze:e1'].vistaEm, null);
  });

  it('cria correção usando workflows do diff determinístico e não os do relatório', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:diff_real');
    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      calcularWorkflowsAfetados: async (base, commit) => {
        assert.equal(base, 'aaaa1111');
        assert.equal(commit, SHA_BRANCH_TESTE);
        return ['wf_real_1', 'wf_real_2'];
      },
    });

    await executarChecagem(ctx.deps);

    const estadoFinal = ctx.dubleEstado.lerDisco();
    assert.equal(estadoFinal.correcoes.length, 1);
    assert.deepEqual(estadoFinal.correcoes[0].workflows, ['wf_real_1', 'wf_real_2']);
    assert.equal(estadoFinal.correcoes[0].branch, 'vigia/20261211-1405-1');
    assert.equal(estadoFinal.correcoes[0].base, 'aaaa1111');
    assert.match(ctx.mensagens[0].texto, /Responda: publicar /);
  });

  it('investigação ok mantém a worktree e registra a conversa com sessionId', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:conversa');
    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async (params) => ({
        ok: true,
        relatorio: criarRelatorioValido({ tenant: 'nb_bronze', branch: params.branch }),
        custoUsd: 1,
        sessionId: 'sess-1',
      }),
    });
    ctx.deps.whatsapp.enviarTexto = async (grupoJid, texto) => {
      ctx.mensagens.push({ grupoJid, texto });
      return { id: 'MSG-1' };
    };

    await executarChecagem(ctx.deps);

    assert.equal(ctx.worktreesLimpas.length, 0);
    const disco = ctx.dubleEstado.lerDisco();
    const codigo = disco.correcoes[0].codigo;
    const conversa = disco.conversas[codigo];
    assert.equal(conversa.tipo, 'caso');
    assert.equal(conversa.sessionId, 'sess-1');
    assert.equal(conversa.codigo, codigo);
    assert.equal(conversa.branch, 'vigia/20261211-1405-1');
    assert.equal(conversa.base, 'aaaa1111');
    assert.equal(conversa.tenant, 'nb_bronze');
    assert.match(conversa.worktree, /vigia_20261211-1405-1$/);
    // A resposta ao relatório leva à conversa.
    assert.equal(disco.mensagensRobo['MSG-1'].conversaId, codigo);
  });

  it('investigação roda dentro de uma vaga dos limites e reserva o teto', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:limites');
    const eventos = [];
    const limites = {
      adquirir: async (prioridade) => {
        eventos.push(`adquirir:${prioridade}`);
        return () => eventos.push('liberar');
      },
      reservar: (usd) => {
        eventos.push(`reservar:${usd}`);
        return { ok: true, confirmar: () => eventos.push('confirmar'), cancelar: () => eventos.push('cancelar') };
      },
      reservado: () => 0,
    };
    const ctx = criarDepsBase({
      limites,
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async (params) => {
        eventos.push('investigar');
        return { ok: true, relatorio: criarRelatorioValido({ tenant: 'nb_bronze', branch: params.branch }), custoUsd: 1 };
      },
    });

    await executarChecagem(ctx.deps);

    assert.deepEqual(eventos, ['reservar:5', 'adquirir:normal', 'investigar', 'liberar', 'confirmar']);
  });

  it('reservas de outras chamadas contam no teto do dia', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:reservado');
    const investigados = [];
    const ctx = criarDepsBase({
      tetoDiaUsd: 20,
      limites: {
        adquirir: async () => () => {},
        reservar: () => ({ ok: false }),
        reservado: () => 20,
      },
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async (params) => {
        investigados.push(params);
        return { ok: true, relatorio: criarRelatorioValido(), custoUsd: 1 };
      },
    });

    await executarChecagem(ctx.deps);

    assert.equal(investigados.length, 0);
    // O saldo volta quando a conversa terminar: não é o teto do dia, então não avisa.
    assert.equal(ctx.mensagens.length, 0);
  });

  it('rodada começa liberando worktrees de conversas vencidas', async () => {
    const removidas = [];
    const ctx = criarDepsBase({ removerWorktree: async (c) => { removidas.push(c); } });
    await ctx.deps.estado.atualizarEstado(ctx.deps.estadoArquivo, (est) => {
      estadoReal.registrarConversa(est, {
        id: 'caso:vigia/velho', tipo: 'caso', sessionId: 's', worktree: '/wt/velho',
        branch: 'vigia/velho', base: 'b', tenant: 't', agora: new Date('2026-12-09T10:00:00.000Z'),
      });
    });

    await executarChecagem(ctx.deps);

    assert.deepEqual(removidas, ['/wt/velho']);
    assert.equal(ctx.dubleEstado.lerDisco().conversas['caso:vigia/velho'].encerrada, 'vencida');
  });

  it('caso sem correção abre conversa pelo branch', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:sem_acao');
    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async () => ({
        ok: true,
        relatorio: criarRelatorioValido({
          tenant: 'nb_bronze', tipo: 'sem_acao', correcao_resumo: null, arquivos: [], workflows: [], branch: null,
        }),
        custoUsd: 1,
        sessionId: 'sess-2',
      }),
    });
    await executarChecagem(ctx.deps);
    const disco = ctx.dubleEstado.lerDisco();
    assert.equal(disco.correcoes.length, 0);
    assert.equal(disco.conversas['caso:vigia/20261211-1405-1'].codigo, null);
  });

  it('investigação sem sessionId ou com falha remove a worktree', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:falha');
    const falha = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async () => ({ ok: false, motivo: 'falha', detalhe: 'x' }),
    });
    await executarChecagem(falha.deps);
    assert.equal(falha.worktreesLimpas.length, 1);

    const semSessao = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
    });
    await executarChecagem(semSessao.deps);
    assert.equal(semSessao.worktreesLimpas.length, 1);
    assert.deepEqual(semSessao.dubleEstado.lerDisco().conversas || {}, {});
  });

  it('correção criada guarda o commit resolvido do branch', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:commit');
    const resolvidos = [];
    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      resolverCommit: async (branch) => {
        resolvidos.push(branch);
        return 'a'.repeat(40);
      },
    });

    await executarChecagem(ctx.deps);

    assert.deepEqual(resolvidos, ['vigia/20261211-1405-1']);
    assert.equal(ctx.dubleEstado.lerDisco().correcoes[0].commit, 'a'.repeat(40));
    assert.deepEqual(ctx.diffsChamados, [{ base: 'aaaa1111', branch: 'a'.repeat(40) }]);
  });

  it('não cria correção e envia relatório sem código quando critério de R1 não é satisfeito', async () => {
    const cenarios = [
      { nome: 'precisa_humano', rel: { precisa_humano: true }, diff: ['wf_core'] },
      { nome: 'gemini_reprovado', rel: { gemini_real: 'reprovado' }, diff: ['wf_core'] },
      { nome: 'decisao_negocio', rel: { tipo: 'decisao_negocio', pergunta: 'Qual regra?' }, diff: ['wf_core'] },
      { nome: 'sem_branch', rel: { branch: null }, diff: ['wf_core'] },
      { nome: 'diff_vazio', rel: {}, diff: [] },
    ];

    for (const cenario of cenarios) {
      const g1 = criarGrupo('nb_bronze', `nb_bronze:${cenario.nome}`);
      const ctx = criarDepsBase({
        coleta: {
          coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
          agruparPorAssinatura: (oc) => oc,
        },
        investigador: async (params) => ({
          ok: true,
          relatorio: criarRelatorioValido({
            tenant: 'nb_bronze',
            branch: params.branch,
            ...cenario.rel,
          }),
          custoUsd: 0.8,
        }),
        calcularWorkflowsAfetados: async () => cenario.diff,
      });

      const res = await executarChecagem(ctx.deps);
      assert.equal(res.investigados, 1, `cenário ${cenario.nome}`);
      assert.equal(ctx.dubleEstado.lerDisco().correcoes.length, 0, `cenário ${cenario.nome} não deve criar correção`);
      assert.equal(ctx.mensagens.length, 1, `cenário ${cenario.nome} deve enviar relatório`);
      assert.doesNotMatch(
        ctx.mensagens[0].texto,
        /Responda: publicar/,
        `cenário ${cenario.nome} não deve trazer código de aprovação`,
      );
    }
  });

  it('erro do n8n (tenant null) é tratado como infraestrutura e não chama atualizarCopiaSimulador', async () => {
    const gInfra = criarGrupo(null, 'n8n:wf_infra:Webhook:timeout', {
      workflowId: 'wf_infra',
      detalhe: { workflowId: 'wf_infra' },
    });

    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [gInfra], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      marcas: {
        lerMarca: (_git, id) => (id === 'wf_infra' ? 'bbbb2222' : null),
        listarMarcas: () => ({ 'no-ar/wf_infra': 'bbbb2222' }),
      },
      calcularWorkflowsAfetados: async (base, commit) => {
        assert.equal(base, 'bbbb2222');
        assert.equal(commit, SHA_BRANCH_TESTE);
        return ['wf_infra'];
      },
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 1, novos: 1, avisos: 0 });
    assert.equal(ctx.simuladorChamadas.length, 0);
    assert.equal(ctx.pacotesCriados[0].infraestrutura, true);
    assert.equal(ctx.pacotesCriados[0].tenant, null);
    assert.equal(ctx.worktreesCriadas[0].base, 'bbbb2222');
  });

  it('correção desatualizada entra na fila e chama substituirDesatualizada com o código novo', async () => {
    const dubleEstado = criarDubleEstado({
      correcoes: [
        {
          codigo: 'OLD2',
          assinatura: 'nb_bronze:antigo',
          tenant: 'nb_bronze',
          branch: 'vigia/20261210-1000-1',
          base: '00001111',
          workflows: ['wf_core'],
          criadaEm: '2026-12-10T10:00:00.000Z',
          status: 'desatualizada',
        },
      ],
    });

    const ctx = criarDepsBase({
      dubleEstado,
      marcas: {
        lerMarca: () => 'cccc3333',
        listarMarcas: () => ({ 'no-ar/wf_core': 'cccc3333' }),
      },
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 1, novos: 0, avisos: 0 });
    assert.equal(ctx.worktreesCriadas[0].base, 'cccc3333');

    const estadoFinal = dubleEstado.lerDisco();
    const antiga = estadoFinal.correcoes.find((c) => c.codigo === 'OLD2');
    const nova = estadoFinal.correcoes.find((c) => c.status === 'pendente');
    assert.equal(antiga.status, 'substituida');
    assert.equal(antiga.substituidaPor, nova.codigo);
    assert.ok(nova);
  });

  it('teto diário atingido impede investigações e envia aviso teto_diario', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:erro_teto');
    const dubleEstado = criarDubleEstado({
      custosDiarios: { '2026-12-11': 20 },
    });

    const ctx = criarDepsBase({
      dubleEstado,
      tetoDiaUsd: 20,
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 0, novos: 1, avisos: 1 });
    assert.equal(ctx.investigacoesChamadas.length, 0);
    assert.equal(ctx.mensagens.length, 1);
    assert.match(ctx.mensagens[0].texto, /AVISO:teto_diario/);
  });

  it('teto da execução respeita saldo restante do teto diário e registra custo gasto', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:saldo_curto');
    const dubleEstado = criarDubleEstado({
      custosDiarios: { '2026-12-11': 17.5 },
    });

    const ctx = criarDepsBase({
      dubleEstado,
      tetoExecucaoUsd: 5,
      tetoDiaUsd: 20,
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async (params) => {
        assert.equal(params.tetoUsd, 2.5);
        return {
          ok: true,
          relatorio: criarRelatorioValido({ tenant: params.tenant, branch: params.branch }),
          custoUsd: 1.75,
        };
      },
    });

    await executarChecagem(ctx.deps);

    assert.equal(dubleEstado.lerDisco().custosDiarios['2026-12-11'], 19.25);
  });

  it('coleta truncada avança ponto de controle apenas até ateQuando', async () => {
    const ctxTrunc = criarDepsBase({
      dubleEstado: criarDubleEstado({ pontoControle: '2026-12-11T13:00:00.000Z' }),
      coleta: {
        coletarErros: async () => ({
          ocorrencias: [],
          truncado: true,
          ateQuando: new Date('2026-12-11T13:42:00.000Z'),
        }),
        agruparPorAssinatura: () => [],
      },
    });

    await executarChecagem(ctxTrunc.deps);
    assert.equal(ctxTrunc.dubleEstado.lerDisco().pontoControle, '2026-12-11T13:42:00.000Z');

    // Quando truncado com ateQuando null, mantém o ponto de controle anterior.
    const ctxNull = criarDepsBase({
      dubleEstado: criarDubleEstado({ pontoControle: '2026-12-11T13:00:00.000Z' }),
      coleta: {
        coletarErros: async () => ({
          ocorrencias: [],
          truncado: true,
          ateQuando: null,
        }),
        agruparPorAssinatura: () => [],
      },
    });

    await executarChecagem(ctxNull.deps);
    assert.equal(ctxNull.dubleEstado.lerDisco().pontoControle, '2026-12-11T13:00:00.000Z');
  });

  it('gerarNomeBranch formata vigia/<AAAAMMDD-HHmm>-<n> em UTC', () => {
    const data = new Date('2026-12-11T09:07:33.000Z');
    assert.equal(gerarNomeBranch(data, 1), 'vigia/20261211-0907-1');
    assert.equal(gerarNomeBranch(data, 2), 'vigia/20261211-0907-2');
  });

  it('não segura estado em memória durante a investigação e preserva mutação concorrente', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:concorrente');
    const dubleEstado = criarDubleEstado({
      correcoes: [
        {
          codigo: 'PUB2',
          assinatura: 'outra:sig',
          tenant: 'outra',
          branch: 'vigia/20261210-0800-1',
          base: '1111aaaa',
          workflows: ['wf_outro'],
          criadaEm: '2026-12-10T08:00:00.000Z',
          status: 'pendente',
        },
      ],
    });

    const ctx = criarDepsBase({
      dubleEstado,
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      investigador: async (params) => {
        // Simula o publicador alterando o estado enquanto a investigação está em andamento.
        dubleEstado.modulo.atualizarEstado(ctx.deps.estadoArquivo, (est) => {
          est.correcoes[0].status = 'publicada';
        });
        return {
          ok: true,
          relatorio: criarRelatorioValido({ tenant: params.tenant, branch: params.branch }),
          custoUsd: 1.0,
        };
      },
    });

    await executarChecagem(ctx.deps);

    const estadoFinal = dubleEstado.lerDisco();
    assert.equal(estadoFinal.correcoes[0].status, 'publicada');
    assert.equal(estadoFinal.correcoes.length, 2);
  });

  it('desatualizada que volta como sem_acao vira substituida sem criar correção', async () => {
    const dubleEstado = criarDubleEstado({
      correcoes: [
        {
          codigo: 'OLD3',
          assinatura: 'nb_bronze:resolvido',
          tenant: 'nb_bronze',
          branch: 'vigia/20261210-1000-1',
          base: '00001111',
          workflows: ['wf_core'],
          criadaEm: '2026-12-10T10:00:00.000Z',
          status: 'desatualizada',
        },
      ],
    });

    const ctx = criarDepsBase({
      dubleEstado,
      investigador: async () => ({
        ok: true,
        relatorio: criarRelatorioValido({
          tipo: 'sem_acao',
          branch: null,
          correcao_resumo: null,
        }),
        custoUsd: 0.5,
      }),
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 1, novos: 0, avisos: 0 });
    const estadoFinal = dubleEstado.lerDisco();
    assert.equal(estadoFinal.correcoes.length, 1);
    assert.equal(estadoFinal.correcoes[0].status, 'substituida');
    assert.equal(estadoFinal.correcoes[0].substituidaPor, null);
    assert.doesNotMatch(ctx.mensagens[0].texto, /Responda: publicar/);
  });
});

// Helper com módulos reais (estado.cjs, relatorio.cjs, coleta.cjs, ficha_tenant.cjs) para testes R2-A.
function criarDepsIntegracao(overrides = {}) {
  const dir = criarDirTemporario();
  const repoDir = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });

  const mensagens = [];
  const logs = [];
  const simuladorChamadas = [];
  const worktreesCriadas = [];
  const pacotesRecebidos = [];
  const investigacoesChamadas = [];
  const diffsChamados = [];
  const agoraFixo = overrides.agora || (() => new Date('2026-12-11T14:05:00.000Z'));

  const deps = {
    estadoArquivo: path.join(dir, 'estado.json'),
    travaArquivo: path.join(dir, 'vigia.lock'),
    repoDir,
    supabase: { select: async () => [] },
    n8n: { execucoesComErro: async () => [] },
    whatsapp: {
      enviarTexto: async (grupoJid, texto) => {
        mensagens.push({ grupoJid, texto });
      },
    },
    grupoJid: '120363000000@g.us',
    agora: agoraFixo,
    aoLog: (msg) => logs.push(msg),
    estado: estadoReal,
    relatorio: relatorioReal,
    coleta: {
      coletarErros: async () => ({ ocorrencias: [], truncado: false, ateQuando: null }),
      agruparPorAssinatura: coletaReal.agruparPorAssinatura,
    },
    marcas: {
      lerMarca: () => 'aaaa1111',
      listarMarcas: () => ({ 'no-ar/wf_core': 'aaaa1111' }),
    },
    atualizarCopiaSimulador: async (tenant) => {
      simuladorChamadas.push(tenant);
    },
    prepararWorktree: async ({ base, branch, tenant }) => {
      worktreesCriadas.push({ base, branch, tenant });
      const worktree = path.join(dir, 'wt', branch.replace(/\//g, '_'));
      fs.mkdirSync(worktree, { recursive: true });
      return {
        worktree,
        branch,
        base,
        limpar: () => {
          fs.rmSync(worktree, { recursive: true, force: true });
        },
      };
    },
    prepararPacote: async (dados) => {
      pacotesRecebidos.push(dados);
      const arquivo = path.join(dir, `pacote-${pacotesRecebidos.length}.json`);
      fs.writeFileSync(arquivo, JSON.stringify(dados), { encoding: 'utf8', mode: 0o600 });
      return arquivo;
    },
    investigador: async (params) => {
      investigacoesChamadas.push(params);
      return {
        ok: true,
        relatorio: criarRelatorioValido({
          tenant: params.tenant || 'infraestrutura',
          branch: params.branch,
        }),
        custoUsd: 1.25,
      };
    },
    calcularWorkflowsAfetados: async (base, branch) => {
      diffsChamados.push({ base, branch });
      return ['wf_core'];
    },
    resolverCommit: async () => SHA_BRANCH_TESTE,
    ...overrides,
  };

  return {
    dir,
    repoDir,
    deps,
    mensagens,
    logs,
    simuladorChamadas,
    worktreesCriadas,
    pacotesRecebidos,
    investigacoesChamadas,
    diffsChamados,
  };
}

describe('rodada de correções R2-A (vigia e estado com módulos reais)', () => {
  it('item 1 e 2: criarCalculadorWorkflowsAfetados prepara worktrees para build e rejeita base ausente sem cair em HEAD', async () => {
    const baseDir = criarDirTemporario();
    const repoDir = path.join(baseDir, 'repo');
    const worktreesBaseDir = path.join(baseDir, 'wts');

    fs.mkdirSync(path.join(repoDir, 'n8n', 'workflows'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'app', 'node_modules'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'n8n', 'workflows', 'NORIA-CORE--wf_core.json'),
      '{"v":1}',
      'utf8',
    );

    const gitComandos = [];
    const git = (args) => {
      gitComandos.push(args);
      if (args[0] === 'worktree' && args[1] === 'add') {
        const destino = args[3];
        fs.mkdirSync(destino, { recursive: true });
      }
      return '';
    };

    const buildsObservados = [];
    const calcular = vigiaModulo.criarCalculadorWorkflowsAfetados({
      git,
      repoDir,
      worktreesBaseDir,
      executarBuild: (cwd, envBuild) => {
        const workflowsPresentes = fs.readdirSync(path.join(cwd, 'n8n', 'workflows'));
        const temNodeModules = fs.existsSync(path.join(cwd, 'app', 'node_modules'));
        buildsObservados.push({ cwd, workflowsPresentes, temNodeModules, envBuild });
        if (cwd.includes('diff-branch')) {
          fs.writeFileSync(
            path.join(cwd, 'n8n', 'workflows', 'NORIA-CORE--wf_core.json'),
            '{"v":2}',
            'utf8',
          );
        }
      },
    });

    // Base ausente não pode cair em HEAD.
    await assert.rejects(() => calcular(null, 'vigia/20261211-1405-1'), /Referência git inválida para base/);
    await assert.rejects(() => calcular('', 'vigia/20261211-1405-1'), /Referência git inválida para base/);

    const afetados = await calcular('abc1234', 'vigia/20261211-1405-1');
    assert.deepEqual(afetados, ['wf_core']);
    assert.equal(buildsObservados.length, 2);
    for (const b of buildsObservados) {
      assert.deepEqual(b.workflowsPresentes, ['NORIA-CORE--wf_core.json']);
      assert.equal(b.temNodeModules, true);
      assert.equal(
        b.envBuild.MAGIA_TEST_MODULES,
        path.join(path.resolve(repoDir), 'app', 'node_modules'),
      );
    }
    assert.equal(
      gitComandos.some((cmd) => cmd.includes('HEAD')),
      false,
    );
  });

  it('item 1 e 2: montarDependencias.prepararWorktree prepara a worktree da investigação e rejeita base ausente', async () => {
    const baseDir = criarDirTemporario();
    const repoDir = path.join(baseDir, 'repo');
    const worktreesDir = path.join(baseDir, 'wts');

    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'n8n', 'workflows'), { recursive: true });
    fs.mkdirSync(path.join(repoDir, 'app', 'node_modules'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'n8n', 'workflows', 'NORIA-CORE--wf_core.json'),
      '{"id":"wf_core"}',
      'utf8',
    );

    const gitComandos = [];
    const gitDuble = (args) => {
      gitComandos.push(args);
      if (args[0] === 'rev-parse') return 'abc1234567890\n';
      if (args[0] === 'worktree' && args[1] === 'add') {
        const destino = args[4];
        fs.mkdirSync(destino, { recursive: true });
      }
      return '';
    };

    const deps = vigiaModulo.montarDependencias(
      {
        SUPABASE_URL: 'https://supa.local',
        SUPABASE_SERVICE_ROLE_KEY: 'supa-key-1234',
        N8N_BASE_URL: 'https://n8n.local',
        N8N_API_KEY: 'n8n-key-1234',
        EVOLUTION_BASE_URL: 'https://evo.local',
        EVOLUTION_API_KEY: 'evo-key-1234',
        EVOLUTION_INSTANCE: 'vigia',
        NORIA_VIGIA_GRUPO_JID: '120363000000@g.us',
        NORIA_VIGIA_REPO_DIR: repoDir,
        NORIA_VIGIA_WORKTREES_DIR: worktreesDir,
      },
      { git: gitDuble },
    );

    // Base ausente não pode cair em HEAD.
    await assert.rejects(
      () => deps.prepararWorktree({ base: null, branch: 'vigia/20261211-1405-1' }),
      /Referência git inválida para base/,
    );

    const wt = await deps.prepararWorktree({
      base: 'abc1234',
      branch: 'vigia/20261211-1405-1',
    });
    try {
      assert.equal(wt.base, 'abc1234567890');
      assert.equal(
        fs.existsSync(path.join(wt.worktree, 'n8n', 'workflows', 'NORIA-CORE--wf_core.json')),
        true,
      );
      assert.equal(fs.existsSync(path.join(wt.worktree, 'app', 'node_modules')), true);
      assert.equal(
        wt.env.MAGIA_TEST_MODULES,
        path.join(path.resolve(repoDir), 'app', 'node_modules'),
      );
      assert.equal(
        gitComandos.some((cmd) => cmd.includes('HEAD')),
        false,
      );
    } finally {
      wt.limpar();
    }
  });

  it('item 2: sem workflowId escolhe a marca no-ar/* mais recente por data do commit e com workflowId usa a marca exata', async () => {
    const ocEvento = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:services_contingency',
      quando: new Date('2026-12-11T14:00:00.000Z'),
      detalhe: { ai_provider: 'services_contingency' },
    };
    const ocN8n = {
      origem: 'n8n',
      tenant: null,
      assinatura: 'n8n:wf_antigo:Webhook:timeout',
      quando: new Date('2026-12-11T13:55:00.000Z'),
      detalhe: { workflowId: 'wf_antigo', node: 'Webhook', message: 'timeout' },
    };

    const datasPorCommit = {
      commit_antigo: '1700000100',
      commit_recente: '1700000900',
    };

    const ctx = criarDepsIntegracao({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [ocEvento, ocN8n], truncado: false, ateQuando: null }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
      git: (args) => {
        if (args[0] === 'show' && args.includes('--format=%ct')) {
          return `${datasPorCommit[args[args.length - 1]]}\n`;
        }
        return '';
      },
      marcas: {
        lerMarca: (_git, id) => (id === 'wf_antigo' ? 'commit_antigo' : 'commit_recente'),
        listarMarcas: () => ({
          'no-ar/wf_antigo': 'commit_antigo',
          'no-ar/wf_recente': 'commit_recente',
        }),
      },
    });

    const res = await executarChecagem(ctx.deps);
    assert.equal(res.investigados, 2);
    assert.equal(ctx.worktreesCriadas[0].tenant, 'clinica_nubia_oficial');
    assert.equal(ctx.worktreesCriadas[0].base, 'commit_recente');
    assert.equal(ctx.worktreesCriadas[1].tenant, null);
    assert.equal(ctx.worktreesCriadas[1].base, 'commit_antigo');
  });

  it('item 2: sem nenhuma marca no-ar/* a rodada não investiga, avisa uma única vez no grupo e registra no log', async () => {
    const oc1 = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:erro_1',
      quando: new Date('2026-12-11T14:00:00.000Z'),
      detalhe: { ai_error: 'erro_1' },
    };
    const oc2 = {
      origem: 'evento',
      tenant: 'arte_bronze',
      assinatura: 'arte_bronze:erro_2',
      quando: new Date('2026-12-11T14:01:00.000Z'),
      detalhe: { ai_error: 'erro_2' },
    };

    const ctx = criarDepsIntegracao({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [oc1, oc2], truncado: false, ateQuando: null }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
      marcas: {
        lerMarca: () => null,
        listarMarcas: () => ({}),
      },
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 0, novos: 2, avisos: 1 });
    assert.equal(ctx.investigacoesChamadas.length, 0);
    assert.equal(ctx.worktreesCriadas.length, 0);
    assert.equal(ctx.mensagens.length, 1);
    assert.match(ctx.mensagens[0].texto, /qual versão de cada IA está no ar/);
    assert.equal(ctx.logs.some((linha) => /marca/i.test(linha)), true);

    // As duas assinaturas ficam na fila persistente para quando houver marcas.
    const salvo = estadoReal.carregarEstado(ctx.deps.estadoArquivo);
    assert.equal(estadoReal.listarAssinaturasPendentes(salvo).length, 2);
  });

  it('item 2: erro n8n com workflowId sem marca no-ar/<id> não cai em HEAD, fica só no log e segue para o próximo', async () => {
    const ocSemMarca = {
      origem: 'n8n',
      tenant: null,
      assinatura: 'n8n:wf_inexistente:HTTP:500',
      quando: new Date('2026-12-11T14:02:00.000Z'),
      detalhe: { workflowId: 'wf_inexistente', node: 'HTTP', message: '500' },
    };
    const ocEvento = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:erro_ok',
      quando: new Date('2026-12-11T14:01:00.000Z'),
      detalhe: { ai_error: 'erro_ok' },
    };

    const ctx = criarDepsIntegracao({
      coleta: {
        coletarErros: async () => ({
          ocorrencias: [ocSemMarca, ocEvento],
          truncado: false,
          ateQuando: null,
        }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
      marcas: {
        lerMarca: (_git, id) => (id === 'wf_core' ? 'aaaa1111' : null),
        listarMarcas: () => ({ 'no-ar/wf_core': 'aaaa1111' }),
      },
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 1, novos: 2, avisos: 0 });
    assert.equal(ctx.worktreesCriadas.length, 1);
    assert.equal(ctx.worktreesCriadas[0].tenant, 'clinica_nubia_oficial');
    assert.equal(ctx.worktreesCriadas[0].base, 'aaaa1111');
    // Workflow interno sem versão registrada: a equipe não tem o que fazer, então só o log registra.
    assert.equal(ctx.mensagens.some((m) => /não sei qual versão está no ar/.test(m.texto)), false);
    assert.equal(ctx.logs.some((linha) => /wf_inexistente/.test(linha)), true);
  });

  it('item 2b: erro de cliente sem marca continua avisando o grupo', async () => {
    const ocCliente = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:erro_x',
      quando: new Date('2026-12-11T14:01:00.000Z'),
      detalhe: { ai_error: 'erro_x' },
    };
    const ctx = criarDepsIntegracao({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [ocCliente], truncado: false, ateQuando: null }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
      resolverBase: async () => null,
    });

    const res = await executarChecagem(ctx.deps);

    assert.equal(res.avisos, 1);
    assert.match(ctx.mensagens[0].texto, /não sei qual versão está no ar/);
  });

  it('item 3: desatualizada que volta como sem_acao encerra como substituida com substituidaPor null usando estado.cjs real', async () => {
    const ctx = criarDepsIntegracao({
      investigador: async () => ({
        ok: true,
        relatorio: criarRelatorioValido({
          tenant: 'clinica_nubia_oficial',
          tipo: 'sem_acao',
          branch: null,
          correcao_resumo: null,
        }),
        custoUsd: 0.4,
      }),
    });

    estadoReal.atualizarEstado(ctx.deps.estadoArquivo, (est) => {
      estadoReal.criarCorrecao(est, {
        assinatura: 'clinica_nubia_oficial:erro_antigo',
        tenant: 'clinica_nubia_oficial',
        branch: 'vigia/20261210-1000-1',
        base: '00001111',
        commit: SHA_BRANCH_TESTE,
        workflows: ['wf_core'],
        agora: new Date('2026-12-10T10:00:00.000Z'),
        gerarCodigo: () => 'OLD7',
      });
      estadoReal.marcarDesatualizadas(est, ['wf_core']);
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 1, novos: 0, avisos: 0 });
    const salvo = estadoReal.carregarEstado(ctx.deps.estadoArquivo);
    assert.equal(salvo.correcoes.length, 1);
    assert.equal(salvo.correcoes[0].status, 'substituida');
    assert.equal(salvo.correcoes[0].substituidaPor, null);
    assert.doesNotMatch(ctx.mensagens[0].texto, /Responda: publicar/);
  });

  it('item 4: usa sempre branchEfetivo e bloqueia correção virando precisa_humano com aviso quando relatorio.branch diverge', async () => {
    const oc = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:branch_suspeito',
      quando: new Date('2026-12-11T14:00:00.000Z'),
      detalhe: { ai_error: 'branch_suspeito' },
    };

    const ctx = criarDepsIntegracao({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [oc], truncado: false, ateQuando: null }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
      investigador: async () => ({
        ok: true,
        relatorio: criarRelatorioValido({
          tenant: 'clinica_nubia_oficial',
          branch: 'dev',
          precisa_humano: false,
        }),
        custoUsd: 1.1,
      }),
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 1, novos: 1, avisos: 1 });
    assert.equal(ctx.diffsChamados.length, 0);
    const salvo = estadoReal.carregarEstado(ctx.deps.estadoArquivo);
    assert.equal(salvo.correcoes.length, 0);
    assert.equal(ctx.mensagens.length, 2);
    assert.match(ctx.mensagens[0].texto, /Alguém da equipe precisa olhar/);
    assert.doesNotMatch(ctx.mensagens[0].texto, /publicar [A-Z0-9]{4}/);
    assert.match(ctx.mensagens[1].texto, /saiu do lugar combinado/);
    assert.equal(ctx.logs.some((linha) => /branch divergente.*recebido dev/.test(linha)), true);
  });

  it('item 5: fila persistente preserva excedente do limite de 2 com exemplos e o investiga na rodada seguinte antes das novas', async () => {
    const oc1 = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:e1',
      quando: new Date('2026-12-11T14:03:00.000Z'),
      detalhe: { ai_error: 'e1' },
    };
    const oc2 = {
      origem: 'evento',
      tenant: 'arte_bronze',
      assinatura: 'arte_bronze:e2',
      quando: new Date('2026-12-11T14:02:00.000Z'),
      detalhe: { ai_error: 'e2' },
    };
    const oc3 = {
      origem: 'evento',
      tenant: 'rharo',
      assinatura: 'rharo:e3_excedente',
      quando: new Date('2026-12-11T14:01:00.000Z'),
      detalhe: { ai_error: 'e3_excedente', message_text: 'exemplo preservado da rodada 1' },
    };
    const oc4Rodada2 = {
      origem: 'evento',
      tenant: 'joyeria',
      assinatura: 'joyeria:e4_nova',
      quando: new Date('2026-12-11T14:40:00.000Z'),
      detalhe: { ai_error: 'e4_nova' },
    };

    let rodada = 1;
    let relogioAtual = new Date('2026-12-11T14:05:00.000Z');
    const ctx = criarDepsIntegracao({
      agora: () => relogioAtual,
      coleta: {
        coletarErros: async () => {
          if (rodada === 1) {
            return { ocorrencias: [oc1, oc2, oc3], truncado: false, ateQuando: null };
          }
          return { ocorrencias: [oc4Rodada2], truncado: false, ateQuando: null };
        },
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
    });

    const r1 = await executarChecagem(ctx.deps);
    assert.deepEqual(r1, { investigados: 2, novos: 3, avisos: 0 });
    assert.deepEqual(
      ctx.investigacoesChamadas.map((c) => c.grupo.assinatura),
      ['clinica_nubia_oficial:e1', 'arte_bronze:e2'],
    );

    // Rodada 2: e3_excedente não se repetiu na coleta, mas deve entrar ANTES de e4_nova com seu exemplo!
    rodada = 2;
    relogioAtual = new Date('2026-12-11T14:50:00.000Z');
    const r2 = await executarChecagem(ctx.deps);
    assert.deepEqual(r2, { investigados: 2, novos: 1, avisos: 0 });
    assert.deepEqual(
      ctx.investigacoesChamadas.slice(2).map((c) => c.grupo.assinatura),
      ['rharo:e3_excedente', 'joyeria:e4_nova'],
    );
    assert.equal(ctx.pacotesRecebidos[2].grupo.exemplos.length, 1);
    assert.equal(
      ctx.pacotesRecebidos[2].grupo.exemplos[0].detalhe.message_text,
      'exemplo preservado da rodada 1',
    );
  });

  it('item 5: assinaturas que falham por tempo, falha, limite_plano ou teto_diario voltam na checagem seguinte com exemplos', async () => {
    const modos = ['tempo', 'falha', 'limite_plano', 'teto_diario'];

    for (const modo of modos) {
      let rodada = 1;
      let relogioAtual = new Date('2026-12-11T14:05:00.000Z');

      const oc = {
        origem: 'evento',
        tenant: 'clinica_nubia_oficial',
        assinatura: `clinica_nubia_oficial:erro_${modo}`,
        quando: new Date('2026-12-11T14:00:00.000Z'),
        detalhe: { ai_error: `erro_${modo}`, message_text: `detalhe_${modo}` },
      };

      const ctx = criarDepsIntegracao({
        agora: () => relogioAtual,
        tetoDiaUsd: 20,
        coleta: {
          coletarErros: async () => ({
            ocorrencias: rodada === 1 ? [oc] : [],
            truncado: false,
            ateQuando: null,
          }),
          agruparPorAssinatura: coletaReal.agruparPorAssinatura,
        },
        investigador: async (params) => {
          if (rodada === 1 && modo !== 'teto_diario') {
            return { ok: false, motivo: modo, detalhe: `falha simulada: ${modo}` };
          }
          return {
            ok: true,
            relatorio: criarRelatorioValido({ tenant: params.tenant, branch: params.branch }),
            custoUsd: 1.0,
          };
        },
      });

      if (modo === 'teto_diario') {
        estadoReal.atualizarEstado(ctx.deps.estadoArquivo, (est) => {
          estadoReal.registrarCusto(est, { usd: 20, agora: relogioAtual });
        });
      }

      const r1 = await executarChecagem(ctx.deps);
      assert.equal(r1.investigados, 0, `modo ${modo} na rodada 1`);
      assert.equal(r1.avisos, 1, `modo ${modo} na rodada 1`);

      // Na rodada 2 (dia seguinte UTC para teto_diario), coleta volta vazia mas a assinatura pendente é investigada!
      rodada = 2;
      relogioAtual =
        modo === 'teto_diario'
          ? new Date('2026-12-12T00:10:00.000Z')
          : new Date('2026-12-11T14:50:00.000Z');

      const r2 = await executarChecagem(ctx.deps);
      assert.equal(r2.investigados, 1, `modo ${modo} deve ser investigado na rodada 2`);
      const ultimoPacote = ctx.pacotesRecebidos[ctx.pacotesRecebidos.length - 1];
      assert.equal(ultimoPacote.grupo.assinatura, `clinica_nubia_oficial:erro_${modo}`);
      assert.equal(ultimoPacote.grupo.exemplos[0].detalhe.message_text, `detalhe_${modo}`);
    }
  });

  it('item 6: aviso teto_diario envia tetoUsd e exibe gasto e teto no relatorio.cjs real', async () => {
    const oc = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:erro_teto',
      quando: new Date('2026-12-11T14:00:00.000Z'),
      detalhe: { ai_error: 'erro_teto' },
    };

    const ctx = criarDepsIntegracao({
      tetoDiaUsd: 20,
      cotacaoDolar: async () => 5,
      coleta: {
        coletarErros: async () => ({ ocorrencias: [oc], truncado: false, ateQuando: null }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
    });

    estadoReal.atualizarEstado(ctx.deps.estadoArquivo, (est) => {
      estadoReal.registrarCusto(est, { usd: 20, agora: new Date('2026-12-11T10:00:00.000Z') });
    });

    const res = await executarChecagem(ctx.deps);
    assert.deepEqual(res, { investigados: 0, novos: 1, avisos: 1 });
    assert.equal(ctx.mensagens.length, 1);
    assert.match(ctx.mensagens[0].texto, /R\$ 100,00 de R\$ 100,00/);
  });

  it('item 7: pacote do caso é gravado com mode 0o600, oculta segredos de env e é removido no finally mesmo em falha', async () => {
    const baseDir = criarDirTemporario();
    const pacotesDir = path.join(baseDir, 'pacotes');
    const repoDir = path.join(baseDir, 'repo');
    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });

    const segredoSupabase = 'supa-secret-valor-999888';
    const segredoN8n = 'n8n-api-chave-777666';
    const envFalso = {
      SUPABASE_URL: 'https://supa.local',
      SUPABASE_SERVICE_ROLE_KEY: segredoSupabase,
      N8N_BASE_URL: 'https://n8n.local',
      N8N_API_KEY: segredoN8n,
      EVOLUTION_BASE_URL: 'https://evo.local',
      EVOLUTION_API_KEY: 'evo-key-555444',
      EVOLUTION_INSTANCE: 'vigia',
      NORIA_VIGIA_GRUPO_JID: '120363000000@g.us',
      NORIA_VIGIA_HOME: path.join(baseDir, 'home'),
      NORIA_VIGIA_REPO_DIR: repoDir,
      NORIA_VIGIA_PACOTES_DIR: pacotesDir,
      NORIA_VIGIA_WORKTREES_DIR: path.join(baseDir, 'wts'),
    };

    const modosGravacao = [];
    const fsInterceptado = {
      ...fs,
      writeFileSync: (arquivo, conteudo, opcoes) => {
        modosGravacao.push({ arquivo, opcoes });
        return fs.writeFileSync(arquivo, conteudo, opcoes);
      },
    };

    const depsMontadas = vigiaModulo.montarDependencias(envFalso, { fsImpl: fsInterceptado });

    const grupoComSegredo = {
      tenant: null,
      assinatura: `n8n:wf_core:HTTP:falha com ${segredoN8n}`,
      ocorrencias: 1,
      exemplos: [
        {
          origem: 'n8n',
          tenant: null,
          assinatura: `n8n:wf_core:HTTP:falha com ${segredoN8n}`,
          quando: new Date('2026-12-11T14:00:00.000Z'),
          detalhe: {
            workflowId: 'wf_core',
            node: 'HTTP',
            message: `Authorization: Bearer ${segredoSupabase} e ${segredoN8n}`,
          },
        },
      ],
      ultimo: new Date('2026-12-11T14:00:00.000Z'),
    };

    let pacoteLidoDuranteInvestigacao = null;
    let caminhoPacoteUsado = null;

    const ctx = criarDepsIntegracao({
      repoDir,
      env: envFalso,
      coleta: {
        coletarErros: async () => ({
          ocorrencias: grupoComSegredo.exemplos,
          truncado: false,
          ateQuando: null,
        }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
      prepararPacote: depsMontadas.prepararPacote,
      investigador: async ({ pacoteArquivo }) => {
        caminhoPacoteUsado = pacoteArquivo;
        pacoteLidoDuranteInvestigacao = fs.readFileSync(pacoteArquivo, 'utf8');
        // Lança erro contendo segredo para confirmar remoção no finally e ocultação no aviso.
        throw new Error(`falha com segredo ${segredoSupabase}`);
      },
    });

    const res = await executarChecagem(ctx.deps);

    assert.equal(res.avisos, 1);
    assert.ok(caminhoPacoteUsado);
    assert.ok(pacoteLidoDuranteInvestigacao);
    assert.equal(pacoteLidoDuranteInvestigacao.includes(segredoSupabase), false);
    assert.equal(pacoteLidoDuranteInvestigacao.includes(segredoN8n), false);
    assert.match(pacoteLidoDuranteInvestigacao, /\[OCULTO\]/);

    // Verifica gravação com mode 0o600.
    const gravacaoPacote = modosGravacao.find((item) => item.arquivo === caminhoPacoteUsado);
    assert.ok(gravacaoPacote);
    assert.equal(gravacaoPacote.opcoes.mode, 0o600);

    // Pacote foi removido no finally mesmo após exceção no investigador.
    assert.equal(fs.existsSync(caminhoPacoteUsado), false);

    // Aviso enviado ao grupo também não expõe o segredo.
    assert.equal(ctx.mensagens[0].texto.includes(segredoSupabase), false);
  });

  it('item 8: montarDependencias usa resolverCaminhos e passa vigiaHome para montarChamada mesmo sem NORIA_VIGIA_HOME', async () => {
    const baseDir = criarDirTemporario();
    const repoDir = path.join(baseDir, 'repo');
    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });

    const chamadasRecebidas = [];
    const deps = vigiaModulo.montarDependencias(
      {
        SUPABASE_URL: 'https://supa.local',
        SUPABASE_SERVICE_ROLE_KEY: 'supa-key-1234',
        N8N_BASE_URL: 'https://n8n.local',
        N8N_API_KEY: 'n8n-key-1234',
        EVOLUTION_BASE_URL: 'https://evo.local',
        EVOLUTION_API_KEY: 'evo-key-1234',
        EVOLUTION_INSTANCE: 'vigia',
        NORIA_VIGIA_GRUPO_JID: '120363000000@g.us',
        NORIA_VIGIA_REPO: repoDir,
      },
      {
        montarChamadaImpl: (params) => {
          chamadasRecebidas.push(params);
          return { comando: 'claude', args: [], env: {}, cwd: params.worktree };
        },
        investigarImpl: async () => ({
          ok: true,
          relatorio: criarRelatorioValido(),
          custoUsd: 0.5,
        }),
      },
    );

    assert.equal(deps.repoDir, path.resolve(repoDir));
    assert.ok(deps.estadoArquivo.endsWith(path.join('.noria-vigia', 'estado.json')));
    assert.ok(deps.travaArquivo.endsWith(path.join('.noria-vigia', 'vigia.lock')));

    await deps.investigador({
      worktree: path.join(baseDir, 'wt'),
      pacoteArquivo: path.join(baseDir, 'caso.json'),
      tetoUsd: 2,
    });

    assert.equal(chamadasRecebidas.length, 1);
    assert.equal(chamadasRecebidas[0].vigiaHome, path.dirname(deps.estadoArquivo));
  });

  it('item 9: atualizarCopiaSimulador só roda com ficha.simulavel, falha nela não é fatal e slug inválido gera ficha null', async () => {
    const raizRealRepo = path.resolve(__dirname, '../../..');
    const ocSimulavel = {
      origem: 'evento',
      tenant: 'clinica_nubia_oficial',
      assinatura: 'clinica_nubia_oficial:erro_sim',
      quando: new Date('2026-12-11T14:03:00.000Z'),
      detalhe: { ai_error: 'erro_sim' },
    };
    const ocNaoSimulavel = {
      origem: 'evento',
      tenant: 'royal_4x4',
      assinatura: 'royal_4x4:erro_sem_copia',
      quando: new Date('2026-12-11T14:02:00.000Z'),
      detalhe: { ai_error: 'erro_sem_copia' },
    };
    const ocSlugInvalido = {
      origem: 'evento',
      tenant: 'Tenant-Invalido-UUID!',
      assinatura: 'Tenant-Invalido-UUID!:erro_slug',
      quando: new Date('2026-12-11T14:01:00.000Z'),
      detalhe: { ai_error: 'erro_slug' },
    };

    const simChamadas = [];
    const ctx = criarDepsIntegracao({
      repoDir: raizRealRepo,
      maxInvestigacoes: 3,
      montarFicha: fichaTenantReal.montarFicha,
      coleta: {
        coletarErros: async () => ({
          ocorrencias: [ocSimulavel, ocNaoSimulavel, ocSlugInvalido],
          truncado: false,
          ateQuando: null,
        }),
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
      atualizarCopiaSimulador: async (tenant) => {
        simChamadas.push(tenant);
        // Falha no simulador não deve abortar a investigação!
        throw new Error('falha transitória no simulador');
      },
    });

    const res = await executarChecagem(ctx.deps);

    assert.deepEqual(res, { investigados: 3, novos: 3, avisos: 0 });
    // Só chamou atualizarCopiaSimulador para o tenant simulável (clinica_nubia_oficial).
    assert.deepEqual(simChamadas, ['clinica_nubia_oficial']);
    assert.equal(ctx.pacotesRecebidos[0].ficha.simulavel, true);
    assert.equal(ctx.pacotesRecebidos[1].ficha.simulavel, false);
    assert.equal(ctx.pacotesRecebidos[2].ficha, null);
    assert.equal(ctx.logs.some((linha) => /simulador/i.test(linha)), true);
  });

  it('item 10: sem repoDir/.git a rodada é pulada com log claro em executarChecagem e executarCli', async () => {
    const dirSemGit = criarDirTemporario();
    let coletou = false;
    const logsChecagem = [];

    const ctx = criarDepsIntegracao({
      repoDir: dirSemGit,
      aoLog: (msg) => logsChecagem.push(msg),
      coleta: {
        coletarErros: async () => {
          coletou = true;
          return { ocorrencias: [], truncado: false, ateQuando: null };
        },
        agruparPorAssinatura: coletaReal.agruparPorAssinatura,
      },
    });

    const resChecagem = await executarChecagem(ctx.deps);
    assert.deepEqual(resChecagem, { investigados: 0, novos: 0, avisos: 0, pulada: true });
    assert.equal(coletou, false);
    assert.equal(ctx.mensagens.length, 0);
    assert.equal(logsChecagem.some((linha) => /\.git|repositório/i.test(linha)), true);

    // executarCli também pula antes mesmo de montar clientes quando repoDir/.git não existe.
    const logsCli = [];
    const resCli = await vigiaModulo.executarCli(
      { NORIA_VIGIA_REPO_DIR: dirSemGit },
      { aoLog: (msg) => logsCli.push(msg) },
    );
    assert.deepEqual(resCli, { investigados: 0, novos: 0, avisos: 0, pulada: true });
    assert.equal(logsCli.some((linha) => /\.git|repositório/i.test(linha)), true);
  });
});
