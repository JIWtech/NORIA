-- PROPOSTA, NÃO APLICADA. JOYERÍA: duas frases do prompt deixam de contrariar o que o motor faz.
-- Rollback: proposta_prompt_sem_conflito_motor_rollback.sql. Aplicar depois de proposta_horario.sql, que confere o prompt atual.
--
-- 1. Troca e reclamação: a extensão passa para a equipe na hora e o motor proíbe terminar com pergunta, mas o prompt mandava
--    perguntar "o essencial". Só a visita em casa espera resposta (bairro e cidade).
-- 2. Visita ao showroom: a IA não vê agenda. O convite "Quer que eu veja os horários disponíveis?" prometia uma consulta que não existe.
--    Quem já pediu a visita vai direto para a equipe, então a resposta não termina com pergunta.
-- O simulador lê os pares deste arquivo com --prompt, então o texto testado no Gemini é o mesmo da proposta.
do $$
declare
  v_tenant constant uuid := '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74';
  v_pairs constant text[] := array[
    ['- Troca, ajuste, reclamação ou atendimento em casa: não prometa troca, visita, prazo nem custo; pergunte apenas o essencial que ainda não foi dito.',
     '- Troca, ajuste ou reclamação: a equipe assume; acolha, sem perguntar nem prometer troca, prazo ou custo. Atendimento em casa: não prometa visita, prazo nem custo; pergunte só bairro e cidade, se ainda não foram ditos.'],
    ['"Quer que eu veja os horários disponíveis?"',
     '"Quer que a equipe veja um horário para você?"; se a pessoa já pediu a visita, diga que a equipe vai ver o horário, sem perguntar']
  ];
  v_prompt text;
begin
  select settings->>'system_prompt' into v_prompt from public.tenant_settings where tenant_id = v_tenant for update;
  if v_prompt is null or md5(v_prompt) <> '1cdb0d4d6d26958c93f02a249fbbae2b' then raise exception 'JOYERIA_PROMPT_DIFERENTE_DO_ESPERADO'; end if;
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'JOYERIA_PROMPT_TRECHO_NAO_UNICO: %', i;
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;
  update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(v_prompt)), updated_at = now()
  where tenant_id = v_tenant;
end $$;
