-- Proposta da Arte Bronze: prompt v3.9.3, cada regra em um lugar só (24/12/2026).
-- REPROVADA NO GEMINI REAL EM 24/12/2026, NÃO APLICAR: à pergunta "Vocês abrem no Natal? E domingo, até que horas?", com as
-- datas já no cadastro, a IA mandou só a saudação de primeira vez e não respondeu. Precisa de nova versão e novo teste.
-- PROPOSTA, NÃO APLICADA. Aplicar só com autorização explícita e DEPOIS de publicar o motor do salão que envia ao redator o
-- horário de funcionamento, os horários extras e as datas especiais do cadastro: antes disso a IA ficaria sem o horário.
-- 1. Horário, horários extras e fim de ano saem do prompt; as quatro datas entram em date_hours (o motor as mostra ao redator).
-- 2. Preços dos exemplos e tempos de máquina saem do prompt: são do catálogo.
-- 3. A condução da resposta de preço sai da dica do flyer tabela_precos e fica no prompt; a dica diz só quando enviar.
-- 4. Pedido de vaga só para montar o biquíni passa para a equipe; a regra geral dizia "nunca". Agora ela traz a exceção.
-- 5. O envio do aviso de remarcação fica só na dica do flyer aviso_sem_remarcacao.
-- Só age sobre o estado conferido em 24/12/2026 (MD5) e só neste tenant. Reaplicar não muda nada.
-- Rollback: 26_proposta_prompt_v3_9_3_sem_duplicacao_rollback.sql.
begin;

do $migration$
declare
  v_id constant uuid := 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
  v_revision constant text := 'arte_bronze_recepcao_v3_9_3_sem_duplicacao';
  v_dates constant jsonb := '{"2026-12-24": {"start": "07:00", "end": "20:00"}, "2026-12-25": {"start": "07:00", "end": "20:00"}, "2026-12-31": {"start": "07:00", "end": "20:00"}, "2027-01-01": {"start": "07:00", "end": "20:00"}}';
  v_hint constant text := 'quando a cliente perguntar valor, preço ou promoção, em geral ou de um serviço, ou pedir a tabela, mas não se a pergunta for só a montagem do biquíni (aí use montagem_biquini) nem se ela já deu dia ou hora para marcar. A imagem mostra todos os valores e a legenda dela já pergunta o dia e o horário';
  v_pairs constant text[] := array[
    ['horário agendado: segunda a sábado, 7h às 20h; domingo, 7h às 12h. Fim de ano: o espaço abre todos os dias, inclusive 24 e 31/12/2026 (quintas) e 25/12/2026 e 01/01/2027 (sextas), das 7h às 20h. Horários extras todos os dias: 05:00, 06:00, 20:30, 21:00 e 22:00, com acréscimo: avise',
     'horário agendado, no horário de funcionamento e nos horários extras que o sistema informa. Horário extra tem acréscimo: avise'],
    ['promoção do mês ❤️ A Máquina 360 está R$ 130,00" e a tabela',
     'promoção do mês ❤️", o valor da Máquina 360 no catálogo, numa frase, e a tabela'],
    ['Thaís: "A Máquina Express está R$ 65,00" (a tabela já foi)',
     'Thaís: só o valor da Máquina Express no catálogo, numa frase (a tabela já foi)'],
    ['siga exatamente a orientação dele sobre valores e pergunta e termine com a tag dele.',
     'a imagem mostra todos os valores e a legenda dela já pergunta o dia e o horário. No texto, se ela citou um serviço, diga só o valor dele numa frase (no Combo Chora Boy, os dois valores e o link do vídeo, se ainda não mandou). Termine aí, sem nenhuma pergunta, com a tag do flyer.'],
    ['Dentro da máquina, a Máquina 360 leva de 20 a 40 minutos e a Máquina Express, 1h30; os 40 minutos são só da 360.',
     'O tempo dentro da máquina é o que está entre parênteses; não use o de uma máquina na outra.'],
    ['não é motivo de passar para a equipe: você não vê a agenda, então não diga se tem ou não vaga, nem escreva [HUMANO_SOLICITADO] por isso.',
     'não é motivo de passar para a equipe, salvo se for só para montar o biquíni: não escreva [HUMANO_SOLICITADO] por isso.'],
    [' (se pedirem para mudar a data de um horário já agendado, envie também [ENVIAR_FLYER:aviso_sem_remarcacao]);', ';'],
    ['Pergunta de vaga, horário ou encaixe (inclusive para hoje) nunca passa para a equipe: siga AGENDAMENTO. Nos demais casos', 'Nos demais casos']
  ];
  v_row public.tenant_settings%rowtype;
  v_prompt text;
begin
  select s.* into v_row
  from public.tenant_settings s
  where s.tenant_id = v_id
  for update of s;

  if not found then
    raise exception 'ARTE_BRONZE_V393_TENANT_NOT_FOUND';
  end if;
  if v_row.settings->>'prompt_revision' = v_revision then
    return;
  end if;
  v_prompt := v_row.settings->>'system_prompt';
  if v_row.settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_9_2_sinal_e_duracao'
    or md5(v_prompt) is distinct from 'ce2d849a355c9eaf31dc11cb7a9a50f6'
    or md5(v_row.business_hours::text) is distinct from '33dec1d4109f1fdba73effbdfbf7e24f'
    or md5((v_row.settings->'business_hours')::text) is distinct from '82cf135fb6984ce7e03c7ceab282257e'
    or (select md5(string_agg(f->>'trigger_hint', '')) from jsonb_array_elements(v_row.settings->'flyers') f
        where f->>'id' = 'tabela_precos') is distinct from '39901f18ebc6d158d602a2c07a94e41f' then
    raise exception 'ARTE_BRONZE_V393_PRECONDITION_FAILED';
  end if;
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) <> length(v_pairs[i][1]) then
      raise exception 'ARTE_BRONZE_V393_TRECHO_NAO_UNICO: %', i;
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;

  update public.tenant_settings
  set business_hours = jsonb_set(v_row.business_hours, '{date_hours}', (v_row.business_hours->'date_hours') || v_dates),
      settings = v_row.settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', v_revision,
        'business_hours', jsonb_set(v_row.settings->'business_hours', '{date_hours}', (v_row.settings->'business_hours'->'date_hours') || v_dates),
        'flyers', (select jsonb_agg(case when f.item->>'id' = 'tabela_precos'
            then f.item || jsonb_build_object('trigger_hint', v_hint) else f.item end order by f.ordem)
          from jsonb_array_elements(v_row.settings->'flyers') with ordinality as f(item, ordem)),
        'arte_bronze_v393_rollback', jsonb_build_object(
          'system_prompt', v_row.settings->>'system_prompt',
          'prompt_revision', v_row.settings->>'prompt_revision',
          'business_hours_column', v_row.business_hours,
          'business_hours', v_row.settings->'business_hours',
          'flyers', v_row.settings->'flyers',
          'applied_prompt_md5', md5(v_prompt)
        )
      ),
      updated_at = now()
  where tenant_id = v_id;
end
$migration$;

commit;
