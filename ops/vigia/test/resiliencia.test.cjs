'use strict';
// Quedas previsíveis: WhatsApp fora, serviço morto no meio, sistemas fora do ar e git ocupado.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const estadoMod = require('../lib/estado.cjs');
const { criarMensageiro } = require('../lib/caixa_saida.cjs');
const { limparTravasAntigas } = require('../lib/trava.cjs');
const { comTravaGit, comTravaGitSync } = require('../lib/trava_git.cjs');
const { criarAgendador } = require('../servico.cjs');

function pastaTemporaria() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-resiliencia-'));
}

function criarAmbienteEnvio() {
  const arquivo = path.join(pastaTemporaria(), 'estado.json');
  const relogio = { agora: new Date('2026-12-16T18:00:00.000Z') };
  const envios = [];
  const logs = [];
  const situacao = { fora: false };
  const mensageiro = criarMensageiro({
    cliente: {
      enviarTexto: async (grupo, texto, opcoes) => {
        if (situacao.fora) throw new Error('Falha ao enviar mensagem na Evolution API (HTTP 500)');
        envios.push({ texto, opcoes });
        return { id: `R${envios.length}` };
      },
    },
    atualizar: (fn) => estadoMod.atualizarEstado(arquivo, fn),
    estadoMod,
    agora: () => relogio.agora,
    aoLog: (msg) => logs.push(msg),
  });
  return { arquivo, relogio, envios, logs, situacao, mensageiro, lerEstado: () => estadoMod.carregarEstado(arquivo) };
}

test('WhatsApp fora do ar: a mensagem espera, sai depois uma vez só e continua ligada à conversa', async () => {
  const amb = criarAmbienteEnvio();
  estadoMod.atualizarEstado(amb.arquivo, (est) => estadoMod.registrarConversa(est, {
    id: 'F7K2', tipo: 'caso', codigo: null, sessionId: 's', worktree: '/w', agora: amb.relogio.agora,
  }));
  amb.situacao.fora = true;
  const enviado = await amb.mensageiro.enviarTexto('g', 'Relatório do caso', { conversaId: 'F7K2' });
  assert.equal(enviado.id, null);
  assert.equal(amb.envios.length, 0);
  assert.ok(amb.logs.some((l) => /HTTP 500/.test(l)));

  // Ainda fora: continua guardada.
  await amb.mensageiro.reenviarPendentes();
  assert.equal(amb.lerEstado().mensagensPendentes.length, 1);

  amb.situacao.fora = false;
  amb.relogio.agora = new Date('2026-12-16T20:00:00.000Z');
  await amb.mensageiro.reenviarPendentes();
  await amb.mensageiro.reenviarPendentes();
  assert.equal(amb.envios.length, 1);
  assert.match(amb.envios[0].texto, /15h[\s\S]*Relatório do caso$/);
  assert.equal(amb.lerEstado().mensagensPendentes.length, 0);
  assert.equal(amb.lerEstado().mensagensRobo.R1.conversaId, 'F7K2');
});

test('recado de momento ("vendo…") não é guardado, e mensagem velha demais é descartada', async () => {
  const amb = criarAmbienteEnvio();
  amb.situacao.fora = true;
  await amb.mensageiro.enviarTexto('g', '🔎 vendo…', { efemera: true });
  await amb.mensageiro.enviarTexto('g', 'Aviso antigo');
  assert.equal(amb.lerEstado().mensagensPendentes.length, 1);

  amb.situacao.fora = false;
  amb.relogio.agora = new Date('2026-12-21T18:00:00.000Z');
  await amb.mensageiro.reenviarPendentes();
  assert.equal(amb.envios.length, 0);
  assert.equal(amb.lerEstado().mensagensPendentes.length, 0);
});

test('envio normal repassa a citação e não leva as opções internas ao WhatsApp', async () => {
  const amb = criarAmbienteEnvio();
  await amb.mensageiro.enviarTexto('g', 'oi', { citar: { id: 'M1', texto: 'x' }, conversaId: 'geral', efemera: true });
  assert.deepEqual(amb.envios[0].opcoes, { citar: { id: 'M1', texto: 'x' } });
  assert.equal(amb.lerEstado().mensagensRobo.R1.texto, 'oi');
});

test('trava deixada por um serviço morto sai na subida, mesmo com o mesmo número de processo', () => {
  const dir = pastaTemporaria();
  const antiga = path.join(dir, 'vigia.lock');
  const nova = path.join(dir, 'git.trava');
  fs.writeFileSync(antiga, `${process.pid}\n`);
  fs.writeFileSync(nova, `${process.pid}\n`);
  const inicioMs = Date.now();
  fs.utimesSync(antiga, new Date(inicioMs - 60000), new Date(inicioMs - 60000));
  fs.utimesSync(nova, new Date(inicioMs + 1000), new Date(inicioMs + 1000));

  const removidas = limparTravasAntigas([antiga, nova, path.join(dir, 'nao-existe.lock')], { inicioMs });
  assert.deepEqual(removidas, [antiga]);
  assert.equal(fs.existsSync(antiga), false);
  assert.equal(fs.existsSync(nova), true);
});

test('git síncrono não congela o serviço quando o mesmo processo segura a trava de forma assíncrona', async () => {
  const trava = path.join(pastaTemporaria(), 'git.trava');
  let soltar;
  const segurando = comTravaGit(trava, () => new Promise((resolve) => { soltar = resolve; }));
  let rodou = false;
  const resultado = comTravaGitSync(trava, () => { rodou = true; return 'ok'; }, { tempoMaximoMs: 0 });
  assert.equal(resultado, 'ok');
  assert.equal(rodou, true);
  assert.equal(fs.existsSync(trava), true, 'a trava continua com quem a pegou');
  soltar();
  await segurando;
  assert.equal(fs.existsSync(trava), false);
});

test('três rodadas seguidas com erro avisam o grupo uma vez por dia; um sucesso zera a conta', async () => {
  const avisos = [];
  let falhar = true;
  let proxima = null;
  const agendador = criarAgendador({
    executarChecagem: async () => { if (falhar) throw new Error('ECONNREFUSED supabase'); return null; },
    setTimeoutImpl: (fn) => { proxima = fn; return 1; },
    clearTimeoutImpl: () => {},
    aoLog: () => {},
    aoErro: () => {},
    aoFalhaPersistente: () => avisos.push('parado'),
  });
  agendador.iniciar();
  const rodar = async (n) => {
    for (let i = 0; i < n; i += 1) {
      proxima();
      for (let t = 0; t < 10; t += 1) await Promise.resolve();
    }
  };
  await rodar(2);
  assert.equal(avisos.length, 0);
  await rodar(10);
  assert.equal(avisos.length, 1);
  falhar = false;
  await rodar(1);
  falhar = true;
  await rodar(3);
  assert.equal(avisos.length, 2);
  // Um dia inteiro parado lembra a equipe de novo.
  await rodar(32);
  assert.equal(avisos.length, 3);
});
