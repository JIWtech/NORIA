-- ARTE BRONZE: mensagens automáticas de agendamento, DESLIGADAS (05/12/2026).
-- Pedido do Ian (05/12): prioridade para o pós-atendimento, 24 horas depois do atendimento, com os cuidados e o convite
-- de manutenção; em segundo, o lembrete 24 horas antes do horário. Questionário: itens 61 e 62 (lembrete, 24 horas),
-- 63 (pós-atendimento e feedback) e 65 (manutenção). Prazo da manutenção: 3 a 15 dias, como no prompt v2.3 e no
-- catálogo (o questionário fala em 5 a 15; o 3 ou 5 fica para confirmar com a Thaís).
-- Decisões do João (05/12): as 24 horas contam do fim do atendimento; o pós-atendimento só sai com "Compareceu"
-- (ou encerrado como concluído); nenhum texto fixo, o Gemini escreve a partir da voz, do objetivo e dos fatos abaixo.
-- O Ian aceitou (05/12) que, sem a marcação de "Compareceu", o pós-atendimento não sai.
-- Plano: docs/operations/plano_mensagens_agendamento_2026-12-05.md.
--
-- Só grava a configuração em tenant_settings.settings.appointment_messages, com enabled=false: nada é enviado e o
-- Gemini não é chamado. Para ligar, é preciso:
--   * a migração supabase/migrations_pending_review/20261205150000_appointment_messages.sql aplicada;
--   * o roteador republicado com o nó "Processar Mensagens de Agendamento";
--   * o aval da Thaís ou do Ian para a voz, os objetivos e os fatos;
--   * autorização para enviar mensagens reais.
-- Os fatos vêm do prompt v2.3 (07_prompt_revisado.sql: PREPARO E CUIDADOS e Manutenção) e do catálogo, e não têm valor
-- em reais; a auditoria do despachante recusa qualquer valor em dinheiro, número, data ou link fora deste contexto. O
-- convite não fala de valor: a manutenção da Máquina 360 está sem valor fora da Black (04_fim_black.sql).
-- 06/12/2026 (plano de 06/12, tarefa A5): o fato da manutenção é condicionado ao catálogo (if_active_for_service). O
-- despachante só o entrega ao Gemini quando o serviço feito (máquina, combo ou promoção das amigas) leva a uma
-- manutenção ativa no catálogo do tenant. Depois do 04, a manutenção da Máquina 360 fica desativada e quem fez só a 360
-- não recebe convite; Intensificação e Clareamento dos pelos não têm manutenção e nunca recebem.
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
        "voice": "Você é a Thaís, da Arte Bronze, espaço de bronzeamento, e escreve em primeira pessoa. O público é feminino: fale no feminino com a cliente, de jeito descontraído e carinhoso, como uma amiga que cuida dela. Pode chamá-la de “minha maravilhosa”, “maravilhosa” ou “linda”. Use português do Brasil natural, sem gírias pesadas nem abreviações, e até dois emojis (☀️, 🤎, ✨). Termine assinando como Thaís.",
        "aftercare": {
          "enabled": false,
          "delay_minutes": 1440,
          "anchor": "end",
          "send_window_minutes": 720,
          "statuses": ["completed", "done"],
          "objective": "Mensagem do dia seguinte à sessão. Primeiro, pergunte como ficou o bronze (ou o serviço feito), com uma pergunta só, curta e leve, sem formulário e sem pedir nota. Depois, lembre os cuidados de depois do bronze. Por fim, só se os fatos falarem da manutenção, convide para ela, dizendo o prazo e que é só chamar por aqui para marcar; sem esse fato, não fale de manutenção nem de retorno. A pergunta sobre o resultado é a única pergunta da mensagem: o convite para a manutenção não é pergunta.",
          "facts": [
            "Cuidados depois do bronze: passar hidratante gelado (tipo Nivea) ou pós-sol, usar protetor solar se estiver muito calor e evitar banho quente nos 2 primeiros dias depois da sessão.",
            {
              "text": "Manutenção: retorno de 3 a 15 dias depois da sessão. Para marcar a manutenção, é só a cliente responder por aqui.",
              "if_active_for_service": {
                "maquina_360": "manutencao_maquina_360",
                "maquina_express": "manutencao",
                "combo_chora_boy_360": "manutencao_combo_chora_boy_360",
                "combo_chora_boy_express": "manutencao_combo_chora_boy_express",
                "promocao_amigas_maquina_express": "manutencao",
                "promocao_amigas_combo_chora_boy_express": "manutencao_combo_chora_boy_express"
              }
            }
          ],
          "max_chars": 500,
          "questions": 1
        },
        "reminder": {
          "enabled": false,
          "lead_minutes": 1440,
          "min_lead_minutes": 120,
          "statuses": ["confirmed", "scheduled"],
          "objective": "Lembrete do horário marcado. Diga o dia, a hora e o serviço e pergunte se a cliente confirma a presença. Depois, lembre em poucas palavras o preparo e o que trazer. O pedido de confirmação é a única pergunta da mensagem.",
          "facts": [
            "Antes da sessão: vir de banho tomado, sem óleo e sem hidratante no corpo. Pode esfoliar a pele em casa antes e pode usar desodorante.",
            "Trazer: óculos de sol, protetor solar para o rosto, sabonete e toalha.",
            "Se surgir algum imprevisto, é só avisar por aqui."
          ],
          "max_chars": 550
        }
      }$messages$::jsonb),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

commit;
