// Conexão do WhatsApp da empresa (aba Integrações). O painel só fala com o roteador do n8n
// (comandos whatsapp_connection_status e whatsapp_connect_qr); a chave da Evolution fica no servidor.
// `send(command, payload, tenantSlug)` é injetado (em produção, requestWhatsAppConnection de integration.js).
import { userFacingError } from '../../utils/userFacingError.js';

// Orientações escritas para o cliente pelo próprio roteador (command_router.js). Qualquer outra mensagem do
// servidor é diagnóstico e não aparece na tela.
const ROUTER_GUIDANCE = [
  /^Só o dono ou um administrador da empresa pode conectar o WhatsApp\.$/,
  /^O WhatsApp desta empresa ainda não está configurado\. Fale com o suporte da Noria\.$/,
  /^Informe o número do WhatsApp com DDD \(ex\.: 22 99999-0000\)\.$/,
  /^Não foi possível falar com o WhatsApp agora\. Tente de novo em instantes\.$/,
  /^O WhatsApp não devolveu o QR Code\. Tente de novo em instantes\.$/,
];

export function whatsappConnectionError(error) {
  const message = String(error?.message || '');
  if (ROUTER_GUIDANCE.some(pattern => pattern.test(message))) return message;
  return userFacingError(error, 'Não foi possível consultar o WhatsApp. Tente novamente.');
}

export const QR_REFRESH_MS = 30000;
export const STATUS_POLL_MS = 3000;

const BADGES = {
  connected: { label: 'Conectado', tone: 'success' },
  connecting: { label: 'Conectando', tone: 'warning' },
  disconnected: { label: 'Desconectado', tone: 'danger' },
};

export function connectionBadge(state) {
  return BADGES[state] || BADGES.disconnected;
}

// Número para o código de pareamento: só dígitos, com DDD (10 a 15 dígitos). Inválido vira ''.
export function normalizePairingPhone(text) {
  const digits = String(text || '').replace(/\D/g, '');
  return digits.length >= 10 && digits.length <= 15 ? digits : '';
}

// Número conectado para exibição: Brasil como +55 (DD) XXXXX-XXXX; outros países, só com "+".
export function formatWhatsAppNumber(digits) {
  const value = String(digits || '').replace(/\D/g, '');
  if (!value) return '';
  const br = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(value);
  return br ? `+55 (${br[1]}) ${br[2]}-${br[3]}` : `+${value}`;
}

// Estado com o número e o nome do perfil conectados (só vêm quando conectado).
export async function fetchWhatsAppConnection(tenantSlug, send) {
  const result = await send('whatsapp_connection_status', {}, tenantSlug);
  return {
    state: BADGES[result?.state] ? result.state : 'disconnected',
    phone: typeof result?.phone === 'string' ? result.phone : '',
    profileName: typeof result?.profile_name === 'string' ? result.profile_name : '',
  };
}

export async function fetchWhatsAppStatus(tenantSlug, send) {
  const result = await send('whatsapp_connection_status', {}, tenantSlug);
  return BADGES[result?.state] ? result.state : 'disconnected';
}

// Desconectar: logout da sessão do WhatsApp (a instância continua e reconecta pelo QR Code).
export async function requestWhatsAppDisconnect(tenantSlug, send) {
  const result = await send('whatsapp_disconnect', {}, tenantSlug);
  return BADGES[result?.state] ? result.state : 'disconnected';
}

export async function requestWhatsAppQr(tenantSlug, phoneText, send) {
  const phone = normalizePairingPhone(phoneText);
  const result = await send('whatsapp_connect_qr', phone ? { phone } : {}, tenantSlug);
  return {
    state: BADGES[result?.state] ? result.state : 'disconnected',
    qrImage: typeof result?.qr_image === 'string' ? result.qr_image : '',
    pairingCode: typeof result?.pairing_code === 'string' ? result.pairing_code : '',
  };
}
