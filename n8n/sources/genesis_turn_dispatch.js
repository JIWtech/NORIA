// Despachante de turno da Gênesis: fonte do nó "CORE | Preparar dispatch Genesis", projetada pelo build. Separado do
// noria_turn_dispatch.js porque lê o lead e o último catálogo mostrado, que a EXT da Gênesis usa, e não grava o pino.
const input = $json || {};
const policy = input.noria_client_policy || {};
if (input.tenant_slug !== 'wesley_automoveis' || policy.contract !== 'noria_policy_v2'
  || policy.tenant_id !== input.tenant_id || policy.tenant_slug !== input.tenant_slug) throw new Error('NORIA_TURN_DISPATCH_POLICY_INVALID');
const base = String($env.SUPABASE_URL || '').replace(/\/$/, ''), key = String($env.SUPABASE_SERVICE_ROLE_KEY || '');
if (!base || !key) throw new Error('NORIA_TURN_DISPATCH_DB_UNAVAILABLE');
const headers={apikey:key,Authorization:'Bearer '+key};
const post=(endpoint,body)=>this.helpers.httpRequest({method:'POST',url:base+'/rest/v1/'+endpoint,headers,body,json:true,timeout:7000});
const get=endpoint=>this.helpers.httpRequest({method:'GET',url:base+'/rest/v1/'+endpoint,headers,json:true,timeout:7000});
let claim=null;
try {
// lifecycle-deployment-preflight: read-only and before any claim.
let readiness;
if (!String($env['NORIA_INGRESS_FORWARD_TOKEN_'+String(input.tenant_slug||'').toUpperCase().replace(/[^A-Z0-9]/g,'_')]||'')) throw new Error('TURN_INGRESS_CONFIG_REQUIRED');
try { readiness=await get('rpc/magia_turn_lifecycle_status'); }
catch (error) { throw new Error('TURN_LIFECYCLE_DEPLOYMENT_REQUIRED:'+String(error?.message||error).slice(0,160)); }
if (readiness?.ready!==true || readiness.contract!=='noria_turn_lifecycle_v1') throw new Error('TURN_LIFECYCLE_DEPLOYMENT_REQUIRED');
const claimResult=await post('rpc/magia_claim_turn',{p_tenant:input.tenant_id,p_chat:input.remoteJid});
claim=claimResult;
if (!claim?.claimed) return {json:{...input,ok:true,skipped:true,noria_terminal:true,reason:String(claim?.reason || 'queue_empty'),noria_preclaimed_turn:claim,noria_dispatch_phase:'turn',noria_dispatch_skip:'queue_empty'}};
if (claim.contract !== 'noria_turn_lifecycle_v1') throw new Error('TURN_LIFECYCLE_RPC_MISMATCH');
const sessionId=String(claim.boundary_id||'');
const messages=Array.isArray(claim.messages)?claim.messages:[];
if (!sessionId || !messages.length || !String(claim.token||'')) throw new Error('NORIA_TURN_DISPATCH_CLAIM_INVALID');
const leadRows=await get('sales_leads?select=id,stage_key,ai_locked,revision,state,product,session_id&tenant_id=eq.'+encodeURIComponent(input.tenant_id)+'&channel_type=eq.whatsapp&chat_id=eq.'+encodeURIComponent(input.remoteJid)+'&session_id=eq.'+encodeURIComponent(sessionId)+'&limit=1');
const lead=Array.isArray(leadRows)?leadRows[0]||null:null;
const eventRows=await get('channel_events?select=id,raw_payload,created_at,delivery_status&tenant_id=eq.'+encodeURIComponent(input.tenant_id)+'&channel_type=eq.whatsapp&external_conversation_id=eq.'+encodeURIComponent(input.remoteJid)+'&direction=eq.outbound&delivery_status=eq.sent&order=created_at.desc,id.desc&limit=31');
const catalogEvent=(Array.isArray(eventRows)?eventRows:[]).find(row=>{
  const raw=row?.raw_payload||{}, context=raw.catalog_context;
  const delivered=row.delivery_status==='sent' && raw.conversation_session_id===sessionId;
  const currentContext=context && context.contract==='noria_catalog_context_v1'
    && context.session_id===sessionId && Array.isArray(context.products) && context.products.every(product=>String(product?.id||''));
  // A legacy id-only payload needs durable proof of this exact session and a
  // confirmed outbound event; a bare array must never cross session boundaries.
  const verifiedLegacy=Array.isArray(raw.catalog_item_ids) && raw.catalog_item_ids.length>0
    && Array.isArray(raw.grouped_message_ids) && raw.grouped_message_ids.length>0;
  return delivered && (currentContext || verifiedLegacy);
});
const catalogContext=catalogEvent?.raw_payload?.catalog_context
  || (catalogEvent?.raw_payload?.catalog_item_ids
    ? {contract:'noria_catalog_context_v1',session_id:sessionId,displayed_at:catalogEvent.created_at||null,source:'verified_channel_event_catalog_item_ids_v1',products:catalogEvent.raw_payload.catalog_item_ids.map(id=>({id:String(id)}))}
    : {products:[],displayed_at:null,source:'none'});
const requestId=String(messages.at(-1)?.event_id||messages.at(-1)?.id||'')+':'+String(claim.token);
return {json:{...input,noria_dispatch_phase:'turn',noria_preclaimed_turn:claim,noria_dispatch_skip:lead?.ai_locked===true?'human_locked':'',contract:'noria_business_operation_v1',operation:'conversation.evaluate',payload:{contract:'noria_business_operation_v1',operation:'conversation.evaluate',tenant_id:input.tenant_id,tenant_slug:input.tenant_slug,session_id:sessionId,request_id:requestId,turn:{message:messages.map(m=>String(m?.text||'')).join('\n\n'),grouped_messages:messages.map(m=>({id:m?.id||'',event_id:m?.event_id||'',text:String(m?.text||'')}))},commercial_state:{stage_key:lead?.stage_key||'',ai_locked:lead?.ai_locked===true,revision:Number(lead?.revision||0),state:lead?.state||{},product:lead?.product||null},catalog_context:catalogContext}}};
} catch (error) {
  // turn-dispatch-lifecycle-v1: no blind retry or swallowed persistence error.
  const status=Number(error?.statusCode||error?.response?.status||error?.response?.statusCode||0);
  const retryable=status===429 || (status>=500 && status<=599)
    || ['ETIMEDOUT','ESOCKETTIMEDOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND','EAI_AGAIN'].includes(String(error?.code||''));
  let finish={retry_queued:false,finish_persisted:false};
  if (claim?.claimed && String(claim.token||'')) {
    try {
      const result=await post('rpc/magia_fail_turn',{p_tenant:input.tenant_id,p_chat:input.remoteJid,p_token:claim.token,p_error:String(error?.message||'dispatch_preparation_failed').slice(0,300),p_retryable:retryable});
      if (result?.finished!==true || result.contract!=='noria_turn_lifecycle_v1') throw new Error('TURN_FAILURE_NOT_PERSISTED');
      finish={...result,finish_persisted:true};
    } catch (finishError) { finish.finish_error=String(finishError?.message||finishError).slice(0,300); }
  }
  return {json:{...input,ok:false,skipped:true,noria_terminal:true,noria_preclaimed_turn:claim||{claimed:false,reason:'dispatch_preparation_failed'},noria_dispatch_phase:'turn',noria_dispatch_skip:'preparation_failed',requires_technical_intervention:finish.retry_queued!==true,noria_dispatch_error:{code:'TURN_DISPATCH_PREPARATION_FAILED',retryable,message:String(error?.message||error).slice(0,300),...finish}}};
}
