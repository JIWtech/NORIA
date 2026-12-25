-- PROPOSTA, NÃO APLICADA. Desfaz proposta_prompt_sem_conflito_motor.sql. Aborta se o prompt tiver sido editado depois.
begin;

do $$
declare
  previous text;
  affected integer;
begin
  select replace(replace(s.settings->>'system_prompt',
      '- Troca, ajuste ou reclamação: a equipe assume; acolha, sem perguntar nem prometer troca, prazo ou custo. Atendimento em casa: não prometa visita, prazo nem custo; pergunte só bairro e cidade, se ainda não foram ditos.',
      '- Troca, ajuste, reclamação ou atendimento em casa: não prometa troca, visita, prazo nem custo; pergunte apenas o essencial que ainda não foi dito.'),
      '"Quer que a equipe veja um horário para você?"; se a pessoa já pediu a visita, diga que a equipe vai ver o horário, sem perguntar',
      '"Quer que eu veja os horários disponíveis?"')
  into previous from public.tenant_settings s
  where s.tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74' for update;
  if previous is null or md5(previous) <> '1cdb0d4d6d26958c93f02a249fbbae2b' then
    raise exception 'JOYERIA_PROMPT_DIFERENTE_DO_ESPERADO';
  end if;
  update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(previous)), updated_at = now()
  where tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74' and settings->>'system_prompt' <> previous;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'JOYERIA_PROMPT_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
