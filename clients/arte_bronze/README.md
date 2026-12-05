# Arte Bronze

O tenant **Arte Bronze** (Thaís Arte Bronze, clínica de bronzeamento em São Gonçalo) usa os seguintes identificadores:

- `tenant_slug`: `arte_bronze`
- `tenant_id`: `a2defb01-44f8-4eb4-ac28-2b420c995a4c`
- instância Evolution: `testes_arte_bronze`, número 5521994037748
- workflow n8n: `s8PSiFqzw3mMfrjG`

O tenant roda no mesmo motor e adaptador do I&C Salon e do Rharo, pelo perfil `arte_bronze` em [`clients/ic_saloon/tenant_profiles.cjs`](../ic_saloon/tenant_profiles.cjs). Esse perfil tem `addressing: 'feminine'`: o público é feminino, e o revisor aceita “minha maravilhosa” e outros tratamentos no feminino.

Com esse motor, a IA não confirma horário sozinha. Ela registra o pedido e a Thaís aprova pelo painel, como pede o item 36 do questionário.

As regras vêm do [questionário respondido pela Thaís](../../docs/escopo_clientes/arte_bronze/). A NB Bronze serviu de referência de segmento, mas não de motor: a EXT da Núbia é presa ao slug `clinica_nubia_oficial`.

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| [`01_onboarding.sql`](01_onboarding.sql) | Cria o tenant desligado. Inclui configurações, prompt `arte_bronze_recepcao_v1`, catálogo com 11 itens, Kanban com 10 colunas, canal, equipe (Thaís), fila de turnos, origem de ingress e follow-up desligado. |
| [`01_onboarding_rollback.sql`](01_onboarding_rollback.sql) | Desfaz o onboarding. Só funciona antes de haver conversas reais. |
| [`02_ativar.sql`](02_ativar.sql) | Liga a IA e a origem de ingress. |
| [`02_desligar.sql`](02_desligar.sql) | Desliga a IA e a origem de ingress, sem apagar dados. |

## Ativação

1. Configurar as variáveis no `noria-ingress-artebronze` (Easypanel), e também no n8n e no n8n-runner, com o sufixo `_ARTE_BRONZE`. Depois reiniciar os três. Os valores secretos ficam fora do Git.
2. Rodar `01_onboarding.sql` no SQL Editor do Supabase.
3. Conferir `GET /healthz` do ingress.
4. Rodar `02_ativar.sql` e testar pelo WhatsApp.

Já feito em 04/12/2026:
- O workflow `s8PSiFqzw3mMfrjG` foi publicado e ativado.
- O ramo `arte_bronze` foi incluído no nó "CORE | Motor conversacional único" do roteador. A versão anterior do roteador era `7743bd17`.
- O webhook da instância aponta para `https://auton8n-noria-ingress-artebronze.tplv5d.easypanel.host/ingress`, com cabeçalho `Authorization`, `MESSAGES_UPSERT`, sem base64.

**Rollback do n8n:**
- Republicar o roteador sem o ramo `arte_bronze`, ou seja, voltar a expressão do nó ao estado com só `ic_salon` e `rharo`.
- Desativar `s8PSiFqzw3mMfrjG`.

## Ajustes de 04/12/2026 (v2) e fim da Black

[`03_ajustes_divulgacao.sql`](03_ajustes_divulgacao.sql) leva o prompt para `arte_bronze_recepcao_v2_divulgacao`. As fontes foram as artes de divulgação da Thaís e as respostas do Shtorache. O rollback está em [`03_ajustes_divulgacao_rollback.sql`](03_ajustes_divulgacao_rollback.sql).

- **Preços:** passam a ser os da promoção Black, prorrogada até 10/12/2026.
- **Manutenção:** separada por máquina (Express R$ 50,00, 360 R$ 90,00).
- **Pix:** chave 21995443348, que é o WhatsApp da arte, com titular Thaís Souza.
- **Duração:** 15 minutos para o clareamento dos pelos e para a intensificação.
- **Idade:** a partir de 14 anos.
- **Feriados:** nenhum dia fechado.
- **Endereço:** Lote 26, como na arte, e as linhas de ônibus 12, 12C, 17B e 492.
- **Máquinas:** os diferenciais de cada máquina entram no prompt.
- **Item 52:** a IA diz que alguém da equipe vai continuar o atendimento e passa a conversa, sem recusar ninguém.

Em **11/12/2026**, rodar [`04_fim_black.sql`](04_fim_black.sql). Ele volta os preços regulares do questionário e tira a Black do prompt.

## Pontos a confirmar com a Thaís

- **Sinal dos Combos Chora Boy:** o questionário só traz o sinal da Máquina Express (R$ 20,00 por vaga) e da Máquina 360 (R$ 50,00).
- **O que compõe o Combo Chora Boy:** a IA não descreve a composição até haver essa informação.
- **Manutenção da Máquina 360:** os R$ 90,00 aparecem só na arte da Black. Continua depois de 10/12?
- **Endereço:** o questionário diz Lote 27 e a arte diz Lote 26. Usamos o 26.
- **Titular do Pix:** usamos Thaís Souza, a responsável no questionário. Confirmar.
- **Horários especiais da semana da Black (02 a 10/12):** não foram cadastrados. Vale o horário regular.
- **Lembrete de 24 horas, mensagem de pós-atendimento e convite de manutenção (5 a 15 dias):** autorizados no questionário, mas não configurados.
- **Follow-up de recuperação (2 horas, 1 dia e 5 dias):** criado desligado. Ligar só com autorização, porque envia mensagens reais.
