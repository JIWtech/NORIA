# Aba Integrações — conectar o WhatsApp por QR — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O dono ou administrador vê o status do WhatsApp da empresa e reconecta por QR Code (ou código) na aba Integrações.

**Architecture:** O painel chama dois comandos novos do roteador do n8n (`POST /webhook/magia-command`), que
conferem sessão e papel e falam com a Evolution usando as variáveis da própria empresa. O painel nunca vê a chave.

**Tech Stack:** React/Vite (`app/`), roteador `n8n/code/command_router.js`, `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-02-integracoes-whatsapp-qr-design.md`

## Global Constraints

- Papéis permitidos: `owner`, `admin`.
- Estados devolvidos: `connected` | `connecting` | `disconnected`.
- QR renova a cada 30 s; status conferido a cada 3 s com a janela aberta.
- Número do pareamento: 10 a 15 dígitos (só dígitos após limpar).
- Mensagem sem configuração: "O WhatsApp desta empresa ainda não está configurado. Fale com o suporte da Noria."
- Nada de publicar no n8n nem enviar WhatsApp real sem autorização; teste local não gera QR da instância real conectada.

## Review Focus

1. Empresa sem variáveis da Evolution → mensagem de configuração, sem chamar a Evolution.
2. Atendente (`agent`) chama o comando → recusado com mensagem de permissão.
3. Instância já conectada e o cliente pede QR → "já conectado", sem chamar `/instance/connect`.
4. Evolution fora do ar/erro → mensagem amigável, painel continua utilizável.
5. Janela fechada → polling para (sem chamadas em segundo plano).

---

### Task 1: Comandos do roteador

**Files:** Modify `n8n/code/command_router.js`; Create `scripts/test_whatsapp_connection_commands.cjs`.

**Interfaces — Produces:** comando `whatsapp_connection_status` → `{ ok, command, state }`;
`whatsapp_connect_qr` (payload opcional `phone`) → `{ ok, command, state, qr_image?, pairing_code? }`.

- [ ] Teste (falha primeiro): status `open`→`connected`, `connecting`→`connecting`, `close`→`disconnected`;
  QR desconectado devolve `qr_image` `data:image/png;base64,...` e `pairing_code` com `phone`; conectado não
  chama `/instance/connect`; `agent` recusado; sem variáveis → mensagem de configuração e zero chamadas;
  telefone inválido recusado; erro da Evolution vira mensagem amigável; nenhum retorno contém a chave.
- [ ] Implementar `whatsappConnection(command, tenantSlug, payload)` antes de `channel_type` obrigatório;
  incluir os comandos na lista e nos papéis `['owner','admin']`.
- [ ] Rodar o teste e `scripts/test_manual_reply_sender.cjs`, `scripts/test_manual_reply_attachment.cjs` (regressão).

### Task 2: Aba Integrações no painel

**Files:** Create `app/src/services/integrations/whatsappConnection.js`,
`app/src/features/integrations/components/IntegrationsPage.jsx`,
`app/src/features/integrations/components/WhatsAppConnectionCard.jsx`,
`app/src/styles/pages/integrations.css`, `app/tests/unit/whatsappConnection.test.js`,
`app/tests/features/integrationsPageRender.test.js`; Modify `app/src/app/App.jsx` (menu e rota) e
`app/src/services/integration.js` (envio do comando interno).

**Interfaces — Consumes:** comandos da Task 1. **Produces:** `connectionBadge(state)` →
`{ label, tone }`; `fetchWhatsAppStatus(tenantSlug)`; `requestWhatsAppQr(tenantSlug, phone?)`;
`normalizePairingPhone(text)` → dígitos ou `''`.

- [ ] Teste (falha primeiro): badge dos três estados; `normalizePairingPhone` aceita "(22) 99999-0000" com DDI
  55 e recusa < 10 dígitos; serviço chama `sendCommand` com o comando certo e repassa `phone` só quando válido.
- [ ] Teste de render: menu tem "Integrações"; cartão mostra "Conectar ao WhatsApp" quando desconectado e
  "Conectado" quando conectado.
- [ ] Implementar; `npm test` completo em `app/` e `vite build`.

### Task 3: Teste local (localhost)

- [ ] Roteador local (`localhost:5678`) rodando `n8n/code/command_router.js` com trava: só os dois comandos novos
  e só a empresa logada de teste; modo demonstração (`DEMO_DESCONECTADO=1`) responde "desconectado" e um QR de
  exemplo sem chamar a Evolution real.
- [ ] Painel local (`painel-local`) com `VITE_N8N_BASE_URL=http://localhost:5678`; conferir no navegador:
  status real (conectado) e, no modo demonstração, QR, renovação e código.
