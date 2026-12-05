-- ARTE BRONZE: mensagens automáticas de agendamento, DESLIGADAS (05/12/2026).
-- Pedido do Ian (05/12): prioridade para o pós-atendimento, 24 horas depois do atendimento, com os cuidados e o convite
-- de manutenção; em segundo, o lembrete 24 horas antes do horário. Questionário: itens 61 e 62 (lembrete, 24 horas),
-- 63 (pós-atendimento e feedback) e 65 (retorno de 5 a 15 dias para a manutenção, com desconto).
-- Decisões do João (05/12): as 24 horas contam do fim do atendimento; o pós-atendimento só sai com "Compareceu"
-- (ou encerrado como concluído). Plano: docs/operations/plano_mensagens_agendamento_2026-12-05.md.
--
-- Só grava a configuração em tenant_settings.settings.appointment_messages, com enabled=false: nada é enviado.
-- Para ligar, é preciso:
--   * a migração supabase/migrations_pending_review/20261205150000_appointment_messages.sql aplicada;
--   * o roteador republicado com o nó "Processar Mensagens de Agendamento";
--   * o aval da Thaís ou do Ian para os textos;
--   * autorização para enviar mensagens reais.
-- Os textos não citam valor em reais: o despachante recusa modelo com R$ ou "reais".
-- Pré-condições: o tenant existe, o registro de desfecho ("Compareceu"/"Não veio") está ligado e a chave ainda não existe.
-- Rollback: 08_mensagens_agendamento_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
begin
  if not exists (select 1 from public.tenants where id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and slug = 'arte_bronze') then
    raise exception 'ARTE_BRONZE_TENANT_MISSING';
  end if;
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings is null then raise exception 'ARTE_BRONZE_SETTINGS_MISSING'; end if;
  if v_settings ? 'appointment_messages' then raise exception 'ARTE_BRONZE_APPOINTMENT_MESSAGES_ALREADY_SET'; end if;
  -- O pós-atendimento depende de a Thaís marcar "Compareceu" no painel.
  if v_settings->'appointment_outcome_tracking' is distinct from 'true'::jsonb then
    raise exception 'ARTE_BRONZE_OUTCOME_TRACKING_OFF';
  end if;

  update public.tenant_settings
  set settings = settings || jsonb_build_object('appointment_messages', $messages${
        "aftercare": {
          "enabled": false,
          "delay_minutes": 1440,
          "anchor": "end",
          "send_window_minutes": 720,
          "statuses": ["completed", "done"],
          "template": "Oi, {nome}! Como ficou seu bronze? ☀️🤎 Para ele durar mais, passe hidratante gelado ou pós-sol, use protetor solar se estiver muito calor e evite banho quente por 2 dias. A manutenção, entre 5 e 15 dias depois da sessão, tem valor especial. Quando quiser marcar, é só me chamar por aqui!"
        },
        "reminder": {
          "enabled": false,
          "lead_minutes": 1440,
          "min_lead_minutes": 120,
          "statuses": ["confirmed", "scheduled"],
          "template": "Oi, {nome}! Passando para lembrar do seu horário: {servicos}, {data}, às {hora} ☀️ Venha de banho tomado, sem óleo e sem hidratante no corpo, e traga óculos de sol, protetor solar para o rosto, sabonete e toalha. Se surgir algum imprevisto, me avise por aqui 🤎"
        }
      }$messages$::jsonb),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

commit;
