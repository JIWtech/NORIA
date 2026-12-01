-- PROPOSTA: não aplicar sem autorização do responsável. Ao aplicar, a JOYERÍA passa a enviar follow-ups reais pelo WhatsApp.
-- Rollback: proposta_follow_up_formato_rollback.sql.
--
-- Causa (28/11): a política de follow-up da JOYERÍA (criada à mão em 23/11) usa {"step_key", "delay_hours"}, mas
-- magia_schedule_followups lê {"key", "delay_minutes", "objective"}. A função pula os passos sem key/delay_minutes e não
-- agenda nada, sem erro. Resultado: nenhum follow-up agendado desde a criação (follow_up_jobs vazio para a JOYERÍA).
--
-- Correção: mesmos três passos (3h, 24h, 15d = 360h) no formato que a função lê. Os objetivos seguem a persona da marca
-- (clients/joyeria/fontes/persona-google-docs.txt: "cliente que sumiu", "follow-up 2" e "follow-up 3"); o texto final é
-- escrito pelo despachante (n8n/code/whatsapp_follow_up_dispatch.js) com o system_prompt do tenant.
-- Proteção: só altera se os passos no ar forem exatamente os da versão com formato errado.
begin;
do $$
declare target uuid; affected integer;
begin
 if (select count(*) from public.tenants where slug='joyeria') <> 1 then raise exception 'JOYERIA_TENANT_CARDINALITY'; end if;
 select id into target from public.tenants where slug='joyeria';
 update public.follow_up_policies p
 set steps = '[
   {"key": "3h", "delay_minutes": 180, "objective": "Perguntar com leveza se ficou alguma dúvida sobre as alianças e oferecer ajuda com modelo e numeração, sem repetir a mensagem anterior."},
   {"key": "24h", "delay_minutes": 1440, "objective": "Retomar o interesse lembrando o que a pessoa buscava e oferecer as opções mais escolhidas pelos casais, sem pressão."},
   {"key": "15d", "delay_minutes": 21600, "objective": "Última retomada: lembrar que o atendimento é personalizado para modelo, numeração e prazo, de forma acolhedora e sem pressão."}
 ]'::jsonb, updated_at = now()
 where p.tenant_id = target and p.channel_type = 'whatsapp' and p.enabled
   and p.steps = '[{"step_key": "3h", "delay_hours": 3}, {"step_key": "24h", "delay_hours": 24}, {"step_key": "15d", "delay_hours": 360}]'::jsonb;
 get diagnostics affected = row_count;
 if affected <> 1 then raise exception 'JOYERIA_POLITICA_DIFERENTE_DO_ESPERADO'; end if;
end $$;
commit;
