-- PROPOSTA, NÃO APLICADA. JOYERÍA: duas frases do prompt deixam de contrariar o que o motor faz.
-- Rollback: proposta_prompt_sem_conflito_motor_rollback.sql. Aplicar depois de proposta_horario.sql, que confere o prompt atual.
--
-- 1. Troca e reclamação: a extensão passa para a equipe na hora e o motor proíbe terminar com pergunta, mas o prompt mandava
--    perguntar "o essencial". Só a visita em casa espera resposta (bairro e cidade).
-- 2. Visita ao showroom: a IA não vê agenda. O convite "Quer que eu veja os horários disponíveis?" prometia uma consulta que não existe.
-- Validar com o Gemini antes de aplicar.
begin;

do $$
declare affected integer;
begin
  update public.tenant_settings s
  set settings = jsonb_set(s.settings, '{system_prompt}', to_jsonb(replace(replace(s.settings->>'system_prompt',
      '- Troca, ajuste, reclamação ou atendimento em casa: não prometa troca, visita, prazo nem custo; pergunte apenas o essencial que ainda não foi dito.',
      '- Troca, ajuste ou reclamação: a equipe assume; acolha, sem perguntar nem prometer troca, prazo ou custo. Atendimento em casa: não prometa visita, prazo nem custo; pergunte só bairro e cidade, se ainda não foram ditos.'),
      '"Quer que eu veja os horários disponíveis?"',
      '"Quer que a equipe veja um horário para você?"'))),
    updated_at = now()
  where s.tenant_id = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74'
    and md5(s.settings->>'system_prompt') = '1cdb0d4d6d26958c93f02a249fbbae2b';
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'JOYERIA_PROMPT_DIFERENTE_DO_ESPERADO'; end if;
end $$;

commit;
