import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { KeyRound, PowerOff, QrCode, RefreshCcw, X } from 'lucide-react';
import { SiWhatsapp } from 'react-icons/si';
import { useModalDialog } from '../../../utils/useModalDialog';
import {
  QR_REFRESH_MS,
  STATUS_POLL_MS,
  connectionBadge,
  fetchWhatsAppConnection,
  fetchWhatsAppStatus,
  formatWhatsAppNumber,
  normalizePairingPhone,
  requestWhatsAppDisconnect,
  requestWhatsAppQr,
  whatsappConnectionError,
} from '../../../services/integrations/whatsappConnection.js';

// Cartão do WhatsApp na aba Integrações: status da instância da empresa e conexão por QR Code ou código.
export function WhatsAppConnectionCard({ tenantSlug, send, initialState = 'loading', initialPhone = '', initialProfileName = '' }) {
  const [state, setState] = useState(initialState);
  const [phone, setPhone] = useState(initialPhone);
  const [profileName, setProfileName] = useState(initialProfileName);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [justConnected, setJustConnected] = useState(false);

  const refresh = useCallback(async () => {
    setChecking(true);
    setError('');
    try {
      const connection = await fetchWhatsAppConnection(tenantSlug, send);
      setState(connection.state);
      setPhone(connection.phone);
      setProfileName(connection.profileName);
    } catch (failure) {
      setError(whatsappConnectionError(failure));
      setState((current) => (current === 'loading' ? 'disconnected' : current));
    } finally {
      setChecking(false);
    }
  }, [tenantSlug, send]);

  useEffect(() => {
    if (initialState === 'loading') refresh();
  }, [initialState, refresh]);

  const handleConnected = useCallback(() => {
    setDialogOpen(false);
    setState('connected');
    setJustConnected(true);
    refresh();
  }, [refresh]);

  const handleClose = useCallback(() => {
    setDialogOpen(false);
    refresh();
  }, [refresh]);

  const handleDisconnected = useCallback(() => {
    setConfirmDisconnect(false);
    setJustConnected(false);
    setState('disconnected');
    setPhone('');
    setProfileName('');
  }, []);

  const badge = state === 'loading' ? { label: 'Verificando…', tone: 'neutral' } : connectionBadge(state);

  return (
    <section className="panel integration-card" aria-labelledby="integration-whatsapp-title">
      <div className="integration-card-header">
        <span className="integration-card-logo whatsapp" aria-hidden="true"><SiWhatsapp size={22} /></span>
        <div className="integration-card-title">
          <h2 id="integration-whatsapp-title">WhatsApp</h2>
          <p>Número de atendimento da empresa.</p>
        </div>
        <span className={`integration-status-badge tone-${badge.tone}`}>{badge.label}</span>
      </div>
      {state === 'connected' && phone && (
        <p className="integration-connected-number">
          <span className="integration-connected-label">Número conectado</span>
          <strong>{formatWhatsAppNumber(phone)}</strong>
          {profileName && <span className="integration-connected-profile">{profileName}</span>}
        </p>
      )}
      {justConnected && state === 'connected' && <p className="integration-success" role="status">WhatsApp conectado!</p>}
      {error && <div className="inline-error" role="alert">{error}</div>}
      <div className="integration-card-actions">
        {state === 'connected' ? (
          <>
            <button type="button" className="secondary-button" onClick={refresh} disabled={checking}>
              <RefreshCcw size={15} /> {checking ? 'Verificando…' : 'Verificar conexão'}
            </button>
            <button type="button" className="secondary-button integration-danger-button" onClick={() => setConfirmDisconnect(true)} disabled={checking}>
              <PowerOff size={15} /> Desconectar
            </button>
          </>
        ) : (
          <button type="button" className="primary-button" onClick={() => { setJustConnected(false); setDialogOpen(true); }} disabled={state === 'loading'}>
            <QrCode size={15} /> Conectar ao WhatsApp
          </button>
        )}
      </div>
      {dialogOpen && (
        <WhatsAppQrDialog tenantSlug={tenantSlug} send={send} onClose={handleClose} onConnected={handleConnected} />
      )}
      {confirmDisconnect && (
        <WhatsAppDisconnectDialog tenantSlug={tenantSlug} send={send} onClose={() => setConfirmDisconnect(false)} onDisconnected={handleDisconnected} />
      )}
    </section>
  );
}

// Confirmação antes de desconectar: derruba o atendimento por este número até reconectar pelo QR Code.
function WhatsAppDisconnectDialog({ tenantSlug, send, onClose, onDisconnected }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { dialogProps } = useModalDialog({ onClose, busy });

  async function confirm() {
    setBusy(true);
    setError('');
    try {
      await requestWhatsAppDisconnect(tenantSlug, send);
      onDisconnected();
    } catch (failure) {
      setError(whatsappConnectionError(failure));
      setBusy(false);
    }
  }

  return createPortal(
    <div className="modal-backdrop" onClick={busy ? undefined : onClose} role="presentation">
      <div {...dialogProps} className="modal-panel confirm-modal-panel whatsapp-qr-dialog" role="dialog" aria-modal="true"
        aria-labelledby="whatsapp-disconnect-title" onClick={(event) => event.stopPropagation()}>
        <div className="confirm-modal-header">
          <div className="confirm-modal-title-row">
            <div className="confirm-danger-icon" aria-hidden="true"><PowerOff size={20} /></div>
            <h3 id="whatsapp-disconnect-title" className="modal-title">Desconectar o WhatsApp?</h3>
          </div>
          <button className="icon-button modal-close-btn" type="button" onClick={onClose} disabled={busy} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="confirm-modal-body">
          <p className="confirm-modal-desc">A IA e a equipe deixam de receber e enviar mensagens por este número até ele ser conectado de novo pelo QR Code.</p>
          {error && <div className="inline-error confirm-error" role="alert">{error}</div>}
        </div>
        <div className="confirm-modal-footer">
          <button type="button" className="secondary-button confirm-cancel-btn" onClick={onClose} disabled={busy}>Voltar</button>
          <button type="button" className="primary-button integration-danger-confirm" onClick={confirm} disabled={busy}>
            {busy ? 'Desconectando…' : 'Desconectar'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function WhatsAppQrDialog({ tenantSlug, send, onClose, onConnected }) {
  const [mode, setMode] = useState('qr');
  const [qrImage, setQrImage] = useState('');
  const [phone, setPhone] = useState('');
  const [pairingCode, setPairingCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const { dialogProps } = useModalDialog({ onClose, busy: false });

  useEffect(() => () => { alive.current = false; }, []);

  const loadQr = useCallback(async (phoneText = '') => {
    setBusy(true);
    setError('');
    try {
      const result = await requestWhatsAppQr(tenantSlug, phoneText, send);
      if (!alive.current) return;
      if (result.state === 'connected') { onConnected(); return; }
      setQrImage(result.qrImage);
      if (phoneText) setPairingCode(result.pairingCode);
    } catch (failure) {
      if (alive.current) setError(whatsappConnectionError(failure));
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [tenantSlug, send, onConnected]);

  // QR: gera ao abrir e renova a cada 30 s, só enquanto a janela está no modo QR.
  useEffect(() => {
    if (mode !== 'qr') return undefined;
    loadQr();
    const timer = setInterval(() => loadQr(), QR_REFRESH_MS);
    return () => clearInterval(timer);
  }, [mode, loadQr]);

  // Status a cada 3 s com a janela aberta: conectou, fecha e avisa.
  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        if (alive.current && await fetchWhatsAppStatus(tenantSlug, send) === 'connected' && alive.current) onConnected();
      } catch { /* a próxima conferência tenta de novo */ }
    }, STATUS_POLL_MS);
    return () => clearInterval(timer);
  }, [tenantSlug, send, onConnected]);

  const validPhone = normalizePairingPhone(phone);

  return createPortal(
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div {...dialogProps} className="modal-panel confirm-modal-panel whatsapp-qr-dialog" role="dialog" aria-modal="true"
        aria-labelledby="whatsapp-qr-title" onClick={(event) => event.stopPropagation()}>
        <div className="confirm-modal-header">
          <div className="confirm-modal-title-row">
            <span className="integration-card-logo whatsapp" aria-hidden="true"><SiWhatsapp size={18} /></span>
            <h3 id="whatsapp-qr-title" className="modal-title">Conectar ao WhatsApp</h3>
          </div>
          <button className="icon-button modal-close-btn" type="button" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="confirm-modal-body">
          {mode === 'qr' ? (
            <>
              <ol className="whatsapp-qr-steps">
                <li>Abra o WhatsApp no celular da empresa.</li>
                <li>Toque em <strong>Aparelhos conectados</strong> e depois em <strong>Conectar aparelho</strong>.</li>
                <li>Aponte a câmera para o código abaixo.</li>
              </ol>
              <div className="whatsapp-qr-frame" aria-live="polite">
                {qrImage ? <img src={qrImage} alt="QR Code para conectar o WhatsApp" /> : <span>{busy ? 'Gerando QR Code…' : 'QR Code indisponível'}</span>}
              </div>
              <p className="whatsapp-qr-hint">O código é renovado sozinho a cada 30 segundos.</p>
              <button type="button" className="secondary-button whatsapp-qr-switch" onClick={() => setMode('code')}>
                <KeyRound size={15} /> Conectar com código
              </button>
            </>
          ) : (
            <>
              <p className="confirm-modal-desc">Informe o número do WhatsApp da empresa com DDD. No celular, em <strong>Aparelhos conectados → Conectar aparelho</strong>, toque em <strong>Conectar com número de telefone</strong> e digite o código.</p>
              <label className="whatsapp-qr-phone">
                <span>Número com DDD</span>
                <input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="22 99999-0000" />
              </label>
              {pairingCode && <p className="whatsapp-pairing-code" aria-live="polite">{pairingCode}</p>}
              <button type="button" className="secondary-button whatsapp-qr-switch" onClick={() => { setPairingCode(''); setMode('qr'); }}>
                <QrCode size={15} /> Voltar para o QR Code
              </button>
            </>
          )}
          {error && <div className="inline-error confirm-error" role="alert">{error}</div>}
        </div>
        <div className="confirm-modal-footer">
          <button type="button" className="secondary-button confirm-cancel-btn" onClick={onClose}>Fechar</button>
          {mode === 'code' && (
            <button type="button" className="primary-button" onClick={() => loadQr(phone)} disabled={busy || !validPhone}>
              {busy ? 'Gerando…' : 'Gerar código'}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
