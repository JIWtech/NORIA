// Estados das campanhas e a chave que impede envio repetido. As transições são garantidas pelo banco (funções broadcast_*)
// e pelo worker do servidor: 'sent' é final e 'unknown' (entrega não comprovada) nunca é reenviado sozinho.
export const RECIPIENT_STATUS = Object.freeze({
  QUEUED: 'queued',
  CLAIMED: 'claimed',
  SENDING: 'sending',
  SENT: 'sent',
  FAILED: 'failed',
  UNKNOWN: 'unknown',
  CANCELLED: 'cancelled',
  SKIPPED: 'skipped',
});

export const CAMPAIGN_STATUS = Object.freeze({
  DRAFT: 'draft',
  QUEUED: 'queued',
  SENDING: 'sending',
  PAUSED: 'paused',
  SENT: 'sent',
  PARTIAL_ERROR: 'partial_error',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

// Uma chave por campanha e contato: a mesma pessoa não entra duas vezes na mesma campanha.
export function computeIdempotencyKey(campaignId, externalConversationId) {
  const cleanCampaign = String(campaignId || '').trim();
  const cleanExternal = String(externalConversationId || '').trim().replace(/@s\.whatsapp\.net$/i, '');
  if (!cleanCampaign || !cleanExternal) {
    throw new Error('campaignId e externalConversationId são obrigatórios para a chave de idempotência');
  }
  return `bcast:${cleanCampaign}:${cleanExternal}`;
}
