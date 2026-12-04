-- Painel: mostra quais conversas são de contatos sem IA (lista de exclusão do tenant), em todos os tenants.
-- A avaliação passa para uma função interna única, usada pelo motor e pelo painel, para os dois nunca divergirem.
-- O comportamento de magia_contact_exclusion_status não muda. Nenhum dado é alterado.
-- Rollback: drop das duas funções novas e recriação de magia_contact_exclusion_status como em 026.
begin;

-- Mesma lógica de 026, sem a trava de papel: só é chamada por funções security definer deste arquivo.
create or replace function public.magia_contact_exclusion_evaluate(p_tenant uuid,p_chat text)
returns jsonb language plpgsql stable set search_path=public,pg_temp as $$
declare cfg jsonb; phone text:=p_chat; candidates text[]; blocked boolean;
begin
  select s.settings into cfg from public.tenant_settings s join public.tenants t on t.id=s.tenant_id
    where t.id=p_tenant and t.status='active' and t.deleted_at is null;
  if not found then raise exception 'Active tenant configuration missing'; end if;
  if coalesce(cfg->>'contact_exclusion_enabled','false')<>'true' then
    return jsonb_build_object('enabled',false,'blocked',false,'reason','disabled');
  end if;
  -- Empty/missing lists must not silently re-enable the bot for an opted-in tenant.
  if not exists(select 1 from public.tenant_ai_excluded_contacts where tenant_id=p_tenant) then
    return jsonb_build_object('enabled',true,'blocked',true,'reason','exclusion_list_empty');
  end if;
  if p_chat like '%@lid' then
    select e.raw_payload->>'exclusion_phone' into phone from public.channel_events e
      where e.tenant_id=p_tenant and e.channel_type='whatsapp' and e.external_conversation_id=p_chat
        and e.direction='inbound' and e.sender_type='contact'
        and e.raw_payload->>'exclusion_phone' ~ '^[1-9][0-9]{9,14}@s[.]whatsapp[.]net$'
      order by e.created_at desc,e.id desc limit 1;
  end if;
  candidates:=public.magia_exclusion_phone_candidates(phone);
  if cardinality(candidates)=0 then
    return jsonb_build_object('enabled',true,'blocked',true,'reason','contact_identity_unresolved');
  end if;
  select exists(select 1 from public.tenant_ai_excluded_contacts e
    where e.tenant_id=p_tenant and e.phone=any(candidates)) into blocked;
  return jsonb_build_object('enabled',true,'blocked',blocked,
    'reason',case when blocked then 'contact_excluded' else 'not_excluded' end,
    'resolved_phone',case when p_chat like '%@lid' then phone else null end);
end $$;
revoke all on function public.magia_contact_exclusion_evaluate(uuid,text) from public,anon,authenticated,service_role;

-- Motor: mesma trava e mesma resposta de antes.
create or replace function public.magia_contact_exclusion_status(p_tenant uuid,p_chat text)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Contact exclusion lookup denied'; end if;
  return public.magia_contact_exclusion_evaluate(p_tenant,p_chat);
end $$;
revoke all on function public.magia_contact_exclusion_status(uuid,text) from public,anon,authenticated;
grant execute on function public.magia_contact_exclusion_status(uuid,text) to service_role;

-- Painel: recebe as conversas da tela e devolve só as de contatos excluídos, nunca a lista de números.
-- Exige membro ativo de tenant ativo (a mesma regra de leitura de channel_events) e conversa do próprio tenant.
-- Exclusão desligada ou lista vazia não marcam nada: a lista vazia é configuração do tenant, não selo por contato.
create or replace function public.magia_panel_contact_exclusions(p_tenant uuid,p_chats text[])
returns text[] language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_user uuid:=auth.uid(); cfg jsonb; excluded text[];
begin
  if v_user is null or not exists(
    select 1 from public.tenants t join public.tenant_members m on m.tenant_id=t.id
    where t.id=p_tenant and t.status='active' and t.deleted_at is null
      and m.user_id=v_user and m.status='active') then
    raise exception 'Contact exclusion panel lookup denied' using errcode='42501';
  end if;
  if coalesce(cardinality(p_chats),0)=0 then return '{}'; end if;
  if cardinality(p_chats)>500 then
    raise exception 'Too many conversations for contact exclusion lookup' using errcode='22023';
  end if;
  select s.settings into cfg from public.tenant_settings s where s.tenant_id=p_tenant;
  if coalesce(cfg->>'contact_exclusion_enabled','false')<>'true'
    or not exists(select 1 from public.tenant_ai_excluded_contacts x where x.tenant_id=p_tenant) then
    return '{}';
  end if;
  select coalesce(array_agg(c.chat order by c.chat),'{}') into excluded
  from (select distinct u.chat from unnest(p_chats) as u(chat)
        where u.chat is not null and length(u.chat)<=128) c
  where exists(select 1 from public.channel_events e
               where e.tenant_id=p_tenant and e.channel_type='whatsapp' and e.external_conversation_id=c.chat)
    and public.magia_contact_exclusion_evaluate(p_tenant,c.chat)->>'reason'='contact_excluded';
  return excluded;
end $$;
revoke all on function public.magia_panel_contact_exclusions(uuid,text[]) from public,anon;
grant execute on function public.magia_panel_contact_exclusions(uuid,text[]) to authenticated,service_role;

notify pgrst,'reload schema';
commit;
