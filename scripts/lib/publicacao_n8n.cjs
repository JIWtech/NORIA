'use strict';
// Função pura para calcular e validar patch de jsCode em workflows do n8n.

const crypto = require('node:crypto');

const normalize = (text) => String(text || '').replace(/\r\n/g, '\n').trimEnd();

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])])
    );
  }
  return value;
}

const equal = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

const digest = (code) => crypto.createHash('sha256').update(normalize(code)).digest('hex');

function nodeConnections(connections, name) {
  const mapa = connections || {};
  return {
    outgoing: mapa[name] || {},
    incoming: Object.entries(mapa).flatMap(([source, types]) =>
      Object.entries(types || {}).flatMap(([type, groups]) =>
        (groups || []).flatMap((group, index) =>
          (group || [])
            .filter((link) => link.node === name)
            .map((link) => ({ source, type, index, link }))
        )
      )
    ),
  };
}

function stripJsCode(item) {
  return { ...item, parameters: { ...item.parameters, jsCode: undefined } };
}

// Trava única dos publicadores: escrever no n8n exige a autorização do responsável, dada a cada execução.
function exigirAutorizacao(env = process.env) {
  if (env.NORIA_PUBLISH_AUTHORIZED !== '1') throw new Error('NORIA_PUBLISH_AUTHORIZED=1 é obrigatório para publicar');
}

// Compara base, local e live aplicando todas as guardas de segurança antes do PUT no n8n.
function prepararPatch({
  base,
  local,
  live,
  onlyNodes,
  expectedVersion,
  expectedNodeHashes,
  workflowId,
}) {
  const id = workflowId ?? live?.id ?? base?.id ?? '';

  if (
    !live ||
    !live.active ||
    !live.versionId ||
    live.versionId !== live.activeVersionId ||
    (expectedVersion !== undefined && live.versionId !== expectedVersion)
  ) {
    throw new Error('VERSION_GUARD: ' + id);
  }

  if (!onlyNodes && !equal(live.connections, base.connections)) {
    throw new Error('LIVE_CONNECTION_DRIFT: ' + id);
  }

  const changes = [];
  for (const node of local.nodes) {
    const prior = base.nodes.find((item) => item.id === node.id);
    if (!prior) throw new Error('NODE_ID_DRIFT: ' + node.id);

    const codeChanged = normalize(node.parameters?.jsCode) !== normalize(prior.parameters?.jsCode);
    if (!equal(stripJsCode(node), stripJsCode(prior))) {
      throw new Error('OUT_OF_SCOPE_LOCAL_CHANGE: ' + node.name);
    }

    if (onlyNodes && !onlyNodes.includes(node.name)) {
      if (codeChanged) throw new Error('OUT_OF_SCOPE_LOCAL_CODE_CHANGE: ' + node.name);
      continue;
    }

    const liveNode = live.nodes.find((item) => item.id === node.id);
    if (!liveNode || liveNode.name !== prior.name || liveNode.type !== prior.type) {
      throw new Error('NODE_ID_DRIFT: ' + node.id);
    }

    if (
      onlyNodes &&
      !equal(nodeConnections(live.connections, node.name), nodeConnections(base.connections, node.name))
    ) {
      throw new Error('LIVE_NODE_CONNECTION_DRIFT: ' + node.name);
    }

    if (typeof prior.parameters?.jsCode === 'string') {
      const expectedHash = expectedNodeHashes?.[node.name] || digest(prior.parameters.jsCode);
      if (digest(liveNode.parameters?.jsCode) !== expectedHash) {
        throw new Error('LIVE_CODE_DRIFT: ' + node.name);
      }
    }

    if (codeChanged) {
      changes.push({
        id: node.id,
        name: node.name,
        code: node.parameters.jsCode,
        oldSha256: digest(liveNode.parameters?.jsCode),
        newSha256: digest(node.parameters.jsCode),
      });
    }
  }

  if (
    (!onlyNodes && live.nodes.length !== base.nodes.length) ||
    local.nodes.length !== base.nodes.length ||
    !changes.length ||
    (onlyNodes && changes.length !== onlyNodes.length)
  ) {
    throw new Error('NODE_COUNT_OR_EMPTY_PATCH: ' + id);
  }

  const nodes = live.nodes.map((node) => {
    const change = changes.find((item) => item.id === node.id);
    return change ? { ...node, parameters: { ...node.parameters, jsCode: change.code } } : node;
  });

  return {
    changes,
    body: {
      name: live.name,
      nodes,
      connections: live.connections,
      settings: live.settings,
    },
  };
}

module.exports = {
  normalize,
  stable,
  equal,
  digest,
  nodeConnections,
  prepararPatch,
  exigirAutorizacao,
};
