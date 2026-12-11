'use strict';
// Testes unitários da checagem do vigia (Tarefa 7 + decisões da rodada R1).

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { executarChecagem, gerarNomeBranch } = require('../lib/checagem.cjs');
const { adquirirTrava } = require('../lib/trava.cjs');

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

  function criarCorrecao(est, { assinatura, tenant, branch, base, workflows, agora, gerarCodigo: gen }) {
    const codigo = (gen || gerarCodigo)();
    const correcao = {
      codigo,
      assinatura,
      tenant,
      branch,
      base,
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
      assert.deepEqual(resultado, { investigados: 0, novos: 0, avisos: 0 });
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
    assert.match(ctx.mensagens[0].texto, /AVISO:limite_plano:nb_bronze/);
    assert.equal(ctx.dubleEstado.lerDisco().assinaturas['nb_bronze::nb_bronze:e1'].vistaEm, null);
  });

  it('cria correção usando workflows do diff determinístico e não os do relatório', async () => {
    const g1 = criarGrupo('nb_bronze', 'nb_bronze:diff_real');
    const ctx = criarDepsBase({
      coleta: {
        coletarErros: async () => ({ ocorrencias: [g1], truncado: false, ateQuando: null }),
        agruparPorAssinatura: (oc) => oc,
      },
      calcularWorkflowsAfetados: async (base, branch) => {
        assert.equal(base, 'aaaa1111');
        assert.equal(branch, 'vigia/20261211-1405-1');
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
      calcularWorkflowsAfetados: async (base, branch) => {
        assert.equal(base, 'bbbb2222');
        assert.equal(branch, 'vigia/20261211-1405-1');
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
