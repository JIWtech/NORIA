# Aba Integrações: conectar o WhatsApp por QR Code

Data: 02/12/2026. Aprovado pelo dono na conversa ("coloque um teste desse via localhost").

## Intenção

O cliente da Noria reconecta o WhatsApp da própria empresa sem depender da equipe: abre a aba
**Integrações**, vê o status do WhatsApp e, se estiver desconectado, gera o **QR Code da Evolution**
(ou um código de pareamento) e escaneia no celular.

## Escopo (etapa 1)

- Reconectar a **instância que já existe** e está configurada no n8n para a empresa
  (`EVOLUTION_API_URL_<SLUG>`, `EVOLUTION_API_KEY_<SLUG>`, `EVOLUTION_INSTANCE_<SLUG>`).
- **Desconectar** (pedido do dono em 02/12): `whatsapp_disconnect` faz o logout da sessão
  (`DELETE /instance/logout/<instância>`); a instância continua e reconecta pelo QR. Botão só com o
  WhatsApp conectado, com confirmação ("A IA e a equipe deixam de receber e enviar mensagens por este
  número até ele ser conectado de novo pelo QR Code."). Instância já desconectada: nada é chamado.
- Fora: criar instância, configurar webhook e guardar credenciais no banco (etapa 2, decisão de
  arquitetura).

## Desenho

- **Local (decisão do dono, 02/12):** o cartão fica **dentro de Configurações**, logo abaixo dos indicadores;
  a aba "Integrações" própria foi testada e retirada do menu.
- **Painel:** cartão "WhatsApp"
  com selo de status (Conectado verde, Conectando amarelo, Desconectado vermelho) e botão "Conectar ao
  WhatsApp", que abre uma janela com o QR (renovado a cada 30 s), o passo a passo no celular e a opção
  "Conectar com código" (número → código de 8 caracteres). O status é conferido a cada 3 s com a janela
  aberta; ao conectar, a janela fecha e o selo fica verde. Só o cartão do WhatsApp (sem "em breve").
- **Roteador do n8n** (`n8n/code/command_router.js`), dois comandos novos, tratados antes das regras de
  conversa:
  - `whatsapp_connection_status` → `GET /instance/connectionState/<instância>`; devolve `state`
    `connected` | `connecting` | `disconnected`.
  - `whatsapp_connect_qr` → confere o status; conectado devolve `connected` sem gerar QR; senão
    `GET /instance/connect/<instância>[?number=<dígitos>]` e devolve `qr_image` (data URI PNG) e
    `pairing_code` quando pedido.
- **Quem pode:** só papéis `owner` e `admin` (quem escaneia controla o WhatsApp da empresa).
- **Segurança:** a chave da Evolution nunca vai ao navegador; só a instância da própria empresa (slug do
  comando, membro conferido); número do pareamento validado (10–15 dígitos); erro da Evolution vira
  mensagem amigável, sem detalhes internos.

## Limitações conhecidas

- Sem registro em banco de quem gerou o QR nesta etapa (não há tabela de auditoria adequada; eventos de
  conversa apareceriam como conversa no painel).
- Empresa sem as variáveis da Evolution no n8n recebe "WhatsApp ainda não configurado; fale com o suporte".
