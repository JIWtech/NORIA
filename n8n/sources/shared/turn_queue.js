// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Fila de turnos da conversa: RPCs do ciclo de vida (claim, commit,
// finish), estado da fila e as provas de commit e término do turno. Usa turn, inputJson, chatId, tenantSlug, env,
// tenantEnvSuffix, os estados turnCommitted, turnFinished, sendAttempted, providerAccepted e deliveryConfirmed e o
// módulo supabase_rest.
async function queueRpc(name, extra = {}) {
  // Check the paired deployment before claim can mutate the queue. The claim
  // response check remains mandatory for fencing and rollout races.
  if (name === 'claim') {
    if (!env('NORIA_INGRESS_FORWARD_TOKEN_' + tenantEnvSuffix(tenantSlug))) {
      throw new Error('TURN_INGRESS_CONFIG_REQUIRED');
    }
    let readiness;
    try {
      readiness = await supabaseGet('/rest/v1/rpc/magia_turn_lifecycle_status');
    } catch (error) {
      throw new Error('TURN_LIFECYCLE_DEPLOYMENT_REQUIRED:' + String(error?.message || error).slice(0, 160));
    }
    if (readiness?.ready !== true || readiness.contract !== 'noria_turn_lifecycle_v1') {
      throw new Error('TURN_LIFECYCLE_DEPLOYMENT_REQUIRED');
    }
  }
  return supabasePost('/rest/v1/rpc/magia_' + name + '_turn', {
    p_tenant: inputJson.tenant_id, p_chat: chatId, ...(turn?.token ? { p_token: turn.token } : {}), ...extra,
  });
}

async function complete(outcome) {
  if (turnFinished) throw new Error('TURN_ALREADY_FINISHED');
  if (outcome === 'retry') {
    const queue = await turnQueueState();
    if (queue?.token !== turn?.token || queue?.phase !== 'processing'
      || turnCommitted || sendAttempted || providerAccepted || deliveryConfirmed) {
      throw new Error('TURN_RETRY_REQUIRES_PROCESSING');
    }
  }
  if (outcome === 'done' && sendAttempted && !deliveryConfirmed) throw new Error('TURN_DELIVERY_NOT_CONFIRMED');
  const result = await queueRpc('finish', { p_outcome: outcome });
  if (result?.finished !== true) throw new Error('TURN_FINISH_NOT_PERSISTED');
  if (result.contract !== 'noria_turn_lifecycle_v1') throw new Error('TURN_LIFECYCLE_RPC_MISMATCH');
  turnFinished = ['done', 'cancelled', 'ready'].includes(result.outcome);
  if (['done', 'cancelled'].includes(outcome) && result.outcome !== outcome) {
    throw new Error('TURN_TERMINAL_NOT_PROVEN:' + String(result.reason || result.outcome));
  }
  if (outcome === 'retry' && result.retry_queued !== true) {
    throw new Error('TURN_RETRY_NOT_QUEUED:' + String(result.reason || result.outcome));
  }
  return result;
}

async function turnQueueState() {
  const rows = await supabaseGet('/rest/v1/conversation_turn_queue?select=phase,token,lease_until'
    + '&tenant_id=eq.' + encodeFilter(inputJson.tenant_id)
    + '&channel_type=eq.whatsapp&chat_id=eq.' + encodeFilter(chatId) + '&limit=1');
  return rows?.[0] || null;
}

async function commit() {
  if (turnCommitted || sendAttempted || turnFinished) throw new Error('TURN_COMMIT_STATE_INVALID');
  const result = await queueRpc('commit');
  if (result?.committed !== true) {
    if (!['new_messages', 'conversation_control_changed'].includes(result?.reason)) {
      throw new Error('TURN_COMMIT_NOT_CONFIRMED:' + String(result?.reason || 'unknown'));
    }
    await complete(result.reason === 'new_messages' ? 'retry' : 'cancelled');
    return false;
  }
  turnCommitted = true;
  if (result.contract !== 'noria_turn_lifecycle_v1') throw new Error('TURN_LIFECYCLE_RPC_MISMATCH');
  return true;
}
