# Módulo Financeiro — desenho

Data: 08/12/2026 · Branch: `hml` · Card Trello: HKQC74bz

## Intenção

Dar ao dono do negócio uma visão financeira do que acontece no atendimento: quanto entrou, quanto deixou de entrar, de onde veio e quanto a NORIA evitou que ele perdesse. O módulo é um BI por cliente, genérico: não conhece os serviços de nenhum tenant e lê o histórico que já existe (agendamentos, catálogo, conversas, follow-ups e funil de vendas).

## Metas, não metas e antimetas

- **Metas:** módulo opcional por tenant, ligado só pela JIW; visível só para dono, administrador e gerente; análises por período, origem e serviço; deixar explícito o que é dado real e o que é estimativa; permitir que o cliente ajuste as premissas dos cálculos.
- **Não metas:** registrar pagamentos, emitir cobrança, integrar com gateway ou ERP.
- **Antimetas:** apresentar estimativa como dinheiro recebido; vazar dados entre tenants; deixar o cliente ativar o módulo sozinho; exigir configuração por cliente para o módulo funcionar.

## Restrições

- O banco não registra dinheiro recebido. Agendamentos não têm preço; o valor vem do catálogo (`metadata.services`, `metadata.service` ou `metadata.service_id` × `external_id`).
- `follow_up_jobs` só é legível pela Nubia via RLS comum.
- Painel sem biblioteca de gráficos; nenhuma dependência nova.
- Aplicar migração em produção exige autorização explícita a cada vez.

## Abordagens consideradas

1. **Tudo no navegador** a partir dos dados já carregados. Simples, mas o painel só carrega uma janela recente e não enxerga follow-ups; o acesso ficaria só na interface.
2. **Relatório no banco (escolhida).** Uma RPC `security definer` monta o relatório do período; premissas editáveis em tabelas novas com RLS; a ativação fica numa tabela que só a JIW escreve. O acesso é garantido no banco, e o cálculo final fica no frontend, testável.
3. **Views materializadas e job de agregação.** Mais rápido em volume grande, mas exige agendamento e invalidação; desproporcional para o volume atual.

O responsável escolheu a 2 ("Então faça o B").

## Decisões do responsável

- Receita = preço do catálogo × atendimento realizado.
- O que não tiver dado concreto vira projeção, visível para o cliente com selo próprio.
- O cliente faz CRUD dos valores relevantes (premissas e preços manuais).
- Mostrar quanto o cliente "deixou de perder" graças a follow-ups e à NORIA.
- Acesso: só dono e gerente (no banco: owner, admin e manager).
- Menu: logo abaixo de Agendamentos.

## Desenho

### Banco — `supabase/migrations/20261208120000_finance_module.sql`

- `tenant_modules(tenant_id, module_key, enabled, …)`: ativação por tenant. Membros ativos leem; ninguém autenticado escreve. A JIW ativa com:
  ```sql
  insert into public.tenant_modules (tenant_id, module_key, enabled, enabled_at)
  values ('<uuid do tenant>', 'finance', true, now())
  on conflict (tenant_id, module_key)
  do update set enabled = true, enabled_at = now(), updated_at = now();
  ```
- `finance_can_access(tenant)`: módulo ativo + membro ativo com papel owner/admin/manager + tenant ativo.
- `tenant_finance_settings`: ticket médio, taxa de comparecimento, conversão de vendas, meta mensal, custo mensal de um atendente, horas por dia, minutos por resposta e janela de follow-up.
- `tenant_finance_service_prices`: preço manual por serviço, chave normalizada sem acento; prevalece sobre o catálogo.
- `finance_report(tenant, from, to)`: devolve agendamentos com itens precificados, origem, marcação fora do horário e após follow-up; atividade diária; tempo de resposta; follow-ups enviados e respondidos; funil de vendas. Erros `FINANCE_FORBIDDEN` e `FINANCE_INVALID_PERIOD` (até 800 dias).
- Rollback: `supabase/migrations_pending_review/20261208120000_finance_module.rollback.sql`.

### Frontend

- `services/finance/financeDataService.js`: leitura dos módulos, RPC, CRUD das premissas e preços, mensagens de erro em português.
- `features/finance/utils/financeAnalytics.js`: classificação do agendamento (realizado, falta, cancelado, futuro, sem desfecho), valoração (catálogo, manual, ticket médio, parcial, sem valor), série temporal, previsão, funil, cortes por serviço, categoria e origem, valor gerado pela NORIA e vendas.
- `features/finance/hooks/useFinanceAccess.js`: esconde o menu e tira o usuário da página quando o tenant não tem o módulo ou o papel não permite.
- `features/finance/components/`: página, gráficos SVG, cartões e formulário de premissas.
- Selos de valor: **Real** (dado do sistema), **Estimado** (catálogo × atendimento), **Projetado** (premissa aplicada ao futuro), **Informado** (valor digitado pelo cliente).

### "Quanto a NORIA evitou que você perdesse"

Soma, sempre com selo de estimativa:

- receita de agendamentos marcados pela IA fora do horário comercial;
- receita de agendamentos feitos após follow-up dentro da janela configurada (um agendamento que cai nos dois casos conta uma vez só);
- só entram agendamentos realizados, futuros ou sem desfecho; faltas e cancelamentos ficam de fora;
- horas de atendimento poupadas (respostas da IA × minutos por resposta), convertidas pelo custo do atendente.

## Deixado para quem constrói

- Pagamento real (sinal, Pix) entra quando houver registro confiável; hoje só `deposit_cents` do funil de vendas.
- Agregação no banco se o limite de 5.000 agendamentos por período ficar apertado.

## Validação e rollback

- Testes: `financeModule.test.js` (PGlite: acesso, RLS, relatório, horários, rollback), `financeAnalytics.test.js` e `financeDataService.test.js`. Suíte completa do painel: 1145 testes passando; build ok.
- Rollback: desativar em `tenant_modules` (some do menu na hora) ou rodar o script de rollback.
