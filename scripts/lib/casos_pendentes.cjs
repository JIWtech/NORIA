'use strict';
// Casos de teste que ainda cobram comportamento antigo. Eles continuam rodando e aparecem como
// "todo", com o motivo, sem reprovar a publicação. Os demais casos do mesmo arquivo valem normalmente.
// Todo prefixo listado precisa corresponder a um caso, para a lista não envelhecer.

function envolver(test, prefixos, motivoDe) {
  const usados = new Set();
  process.on('exit', () => {
    const sobrando = prefixos.filter(prefixo => !usados.has(prefixo));
    if (sobrando.length) {
      console.error('CASO_SEM_CORRESPONDENCIA: ' + sobrando.join(' | '));
      process.exitCode = 1;
    }
  });
  return (nome, ...resto) => {
    const corpo = resto.at(-1);
    const opcoes = resto.length > 1 ? resto[0] : {};
    const prefixo = prefixos.find(item => nome.startsWith(item));
    if (prefixo) usados.add(prefixo);
    const motivo = motivoDe(prefixo);
    return test(nome, motivo ? { ...opcoes, todo: motivo } : opcoes, corpo);
  };
}

// { motivo: [começo do nome de cada caso pendente] }
function comPendentes(test, porMotivo) {
  const motivos = new Map(Object.entries(porMotivo).flatMap(([motivo, prefixos]) => prefixos.map(prefixo => [prefixo, motivo])));
  return envolver(test, [...motivos.keys()], prefixo => motivos.get(prefixo));
}

// Só os casos listados valem; o resto do arquivo fica pendente pelo mesmo motivo.
function soValem(test, motivo, prefixos) {
  return envolver(test, prefixos, prefixo => (prefixo ? '' : motivo));
}

module.exports = { comPendentes, soValem };
