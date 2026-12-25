// confirm_payment_signal no roteador (n8n/code/command_router.js), no modo conversation_core_v1.
// Rodar: node --test scripts/test_confirm_payment_core.cjs
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
const fn=new AsyncFunction('$json','$env','$vars',fs.readFileSync(path.join(__dirname,'../n8n/code/command_router.js'),'utf8'));

const FLYER={id:'aviso_sem_remarcacao',title:'Aviso',active:true,storage_bucket:'product-catalog',storage_path:'clinic/flyers/aviso.jpg',
  mime_type:'image/jpeg',file_name:'aviso.jpg',caption:''};

// failMedia: true derruba todo envio de imagem; um texto derruba só a imagem cujo link termina com ele.
async function run({status='payment_reported',chat='chat',member=true,race=false,failSend=false,failMedia=false,metadata={},settings={},payload={}}={}) {
  const row={id:'appt',tenant_id:'clinic',channel_type:'whatsapp',external_conversation_id:chat,status,metadata,contact_name:'Ana Souza',
    starts_at:'2026-12-12T13:00:00Z',updated_at:'2026-09-25T10:00:00Z'};
  const sends=[];const writes=[];
  // Índice único channel_events_command_unique (tenant_slug, command_id): em produção, repetir o comando não grava o evento.
  const commands=new Set();
  const record=(event,id)=>{
    if(event.command_id&&commands.has(event.command_id))throw Error('409 duplicate key value violates unique constraint "channel_events_command_unique"');
    commands.add(event.command_id);writes.push(event);return [{id}];
  };
  const req=async({method,url,body})=>{
    const u=new URL(url);const table=u.pathname.split('/').at(-1);
    if(u.hostname==='evo.test'){
      const media=u.pathname.includes('/sendMedia/');
      if(failSend&&!media)throw Error('timeout');
      if(media&&(failMedia===true||(failMedia&&body.media.endsWith(failMedia))))throw Error('media timeout');
      sends.push({media,body});return {key:{id:media?'flyer-message-'+sends.filter(s=>s.media).length:'confirmed-message'}};
    }
    if(table==='user')return {id:'owner',email:'owner@example.test'};
    if(table==='tenants')return [{id:'clinic',slug:'clinic',status:'active'}];
    if(table==='tenant_members')return member?[{role:'owner',status:'active'}]:[];
    if(table==='tenant_settings'){
      if(u.searchParams.get('select')==='timezone')return [{timezone:'America/Sao_Paulo'}];
      return [{settings:{whatsapp_processing_mode:'conversation_core_v1',payment_signal_confirmation_message:'Reserva confirmada! Regras de cancelamento.',...settings}}];
    }
    if(table==='appointments'){
      assert.equal(u.searchParams.get('tenant_id'),'eq.clinic');
      if(method==='GET')return [{...row}];
      if(race&&u.searchParams.has('updated_at'))return [];
      if(u.searchParams.has('status')&&u.searchParams.get('status')!=='eq.'+row.status)return [];
      Object.assign(row,body);writes.push(body);return [{...row}];
    }
    if(table==='channel_events')return record(body,'event');
    if(table==='magia_record_turn_control_event')return record(body.p_event,'control-event');
    throw Error('Unexpected '+url);
  };
  const input={headers:{authorization:'Bearer test'},body:{command:'confirm_payment_signal',tenant_slug:'clinic',payload:{appointment_id:'appt',channel_type:'whatsapp',external_conversation_id:'chat',...payload}}};
  const env={SUPABASE_URL:'https://db.test',SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'fake',EVOLUTION_API_URL_CLINIC:'https://evo.test',EVOLUTION_API_KEY_CLINIC:'fake',EVOLUTION_INSTANCE_CLINIC:'clinic'};
  return {result:(await fn.call({helpers:{httpRequest:req}},input,env,{})).json,sends,writes,row};
}
const deposit={appointment_request:{mode:'operator_confirmation',deposit_after_availability:true}};

test('operator click sends receipt once then confirms appointment and emits kanban event',async()=>{
  const r=await run();assert.equal(r.result.ok,true,JSON.stringify(r.result));assert.equal(r.sends.length,1);assert.equal(r.row.status,'confirmed');
  assert.equal(r.writes.at(-1).stage,'Agendamento confirmado');
  assert.equal('flyer_delivery' in r.result,false);
});
test('confirmed appointment is idempotent, cannot send receipt again',async()=>{
  const r=await run({status:'confirmed'});assert.equal(r.result.ok,true);assert.equal(r.sends.length,0);
});
test('wrong contact or unauthorized operator cannot send or change payment',async()=>{
  for(const options of [{chat:'other'},{member:false},{status:'pending_payment'}]){
    const r=await run(options);assert.equal(r.result.ok,false);assert.equal(r.sends.length,0);assert.equal(r.writes.length,0);
  }
});
test('concurrent click loses optimistic lock before send',async()=>{
  const r=await run({race:true});assert.equal(r.result.ok,false);assert.equal(r.sends.length,0);
});
test('uncertain delivery remains blocked and is never confirmed or blindly resent',async()=>{
  const r=await run({failSend:true});assert.equal(r.result.ok,false);assert.equal(r.row.status,'payment_reported');
  assert.equal(r.row.metadata.signal_confirmation_state,'uncertain');
  const retry=await run({metadata:r.row.metadata});assert.equal(retry.sends.length,0);assert.equal(retry.result.ok,false);
});
test('entrega incerta do sinal: a equipe confere no WhatsApp e o cartão destrava, sem novo envio',async()=>{
  const uncertain=(await run({failSend:true})).row.metadata;
  const delivered=await run({metadata:uncertain,payload:{uncertain_resolution:'delivered'}});
  assert.equal(delivered.result.ok,true,JSON.stringify(delivered.result));assert.equal(delivered.sends.length,0);
  assert.equal(delivered.row.status,'confirmed');assert.equal(delivered.row.metadata.signal_confirmation_state,'sent');
  assert.equal(delivered.row.metadata.payment_status,'confirmed_by_operator');
  const lost=await run({metadata:uncertain,payload:{uncertain_resolution:'not_delivered'}});
  assert.equal(lost.result.ok,true,JSON.stringify(lost.result));assert.equal(lost.sends.length,0);
  assert.equal(lost.row.status,'payment_reported');assert.deepEqual(lost.row.metadata,{});
  const retry=await run({metadata:lost.row.metadata});assert.equal(retry.row.status,'confirmed');assert.equal(retry.sends.length,1);
});
test('envio do sinal em andamento só pode ser conferido depois de 2 minutos',async()=>{
  const sending=at=>({signal_confirmation_state:'sending',signal_confirmation_command:'envio',signal_confirmation_at:at});
  const payload={uncertain_resolution:'delivered'};
  const recent=await run({metadata:sending(new Date().toISOString()),payload});
  assert.equal(recent.result.ok,false);assert.equal(recent.writes.length,0);
  const stuck=await run({metadata:sending('2026-09-25T10:00:00Z'),payload});
  assert.equal(stuck.result.ok,true,JSON.stringify(stuck.result));assert.equal(stuck.row.status,'confirmed');assert.equal(stuck.sends.length,0);
});
test('conferência do sinal é recusada sem entrega incerta, com resposta inválida ou se o cartão mudou',async()=>{
  const uncertain={signal_confirmation_state:'uncertain',signal_confirmation_command:'envio'};
  for(const options of [{metadata:{}},{metadata:uncertain,payload:{uncertain_resolution:'talvez'}},{metadata:uncertain,race:true},{metadata:uncertain,chat:'other'}]){
    const r=await run({payload:{uncertain_resolution:'delivered'},...options});
    assert.equal(r.result.ok,false);assert.equal(r.writes.length,0);assert.equal(r.sends.length,0);
  }
});

test('sinal em 3 etapas: confirma direto de pending_payment (sinal pago no espaço) e aguardando_verificacao',async()=>{
  for(const status of ['pending_payment','aguardando_verificacao','payment_reported']){
    const r=await run({status,settings:deposit});
    assert.equal(r.result.ok,true,status+': '+JSON.stringify(r.result));assert.equal(r.row.status,'confirmed');assert.equal(r.sends.length,1);
  }
});
test('mensagem de confirmação com {servicos} {data} {hora} {nome} sai preenchida no fuso do tenant',async()=>{
  const r=await run({metadata:{services:['Máquina 360']},settings:{payment_signal_confirmation_message:'',
    payment:{confirmation_message:'Prontinho, {nome}: {servicos}, {data}, às {hora}.'}}});
  assert.equal(r.result.ok,true,JSON.stringify(r.result));
  assert.equal(r.sends[0].body.text,'Prontinho, Ana Souza: Máquina 360, sábado, 12 de dezembro, às 10:00.');
  assert.equal(r.writes.find(w=>w.service==='appointment_payment_confirmed').message_text,r.sends[0].body.text);
});
test('flyer da confirmação (payment.confirmation_flyer_id) sai depois do texto e fica no histórico',async()=>{
  const r=await run({settings:{flyers:[FLYER],payment:{confirmation_flyer_id:'aviso_sem_remarcacao'}}});
  assert.equal(r.result.ok,true,JSON.stringify(r.result));
  assert.deepEqual(r.sends.map(s=>s.media),[false,true]);
  assert.equal(r.sends[1].body.media,'https://db.test/storage/v1/object/public/product-catalog/clinic/flyers/aviso.jpg');
  assert.equal(r.sends[1].body.mediatype,'image');
  assert.deepEqual(r.result.flyer_delivery,[{sent:true,id:'flyer-message-1',flyer_id:'aviso_sem_remarcacao'}]);
  const flyerEvent=r.writes.find(w=>w.service==='operator_flyer');
  assert.equal(flyerEvent.raw_payload.media.origin,'operator');
  // Quem pausa a IA é o evento da confirmação, que tem origem comprovada. Um flyer com handoff viraria o último controle da
  // conversa sem origem, e o próximo turno pararia em TURN_CONTROL_ORIGIN_REQUIRED (magia_turn_suppression_status).
  assert.equal(flyerEvent.handoff,false);
  assert.equal(r.writes.find(w=>w.service==='appointment_payment_confirmed').handoff,true);
});
const flyer=id=>({...FLYER,id,storage_path:'clinic/flyers/'+id+'.jpg',file_name:id+'.jpg'});
const LISTA=['aviso_sem_remarcacao','endereco','informativo','o_que_trazer'];
test('lista de flyers da confirmação: saem todos, na ordem, depois do texto, e cada um fica no histórico',async()=>{
  const r=await run({settings:{flyers:[...LISTA].reverse().map(flyer),payment:{confirmation_flyer_id:LISTA}}});
  assert.equal(r.result.ok,true,JSON.stringify(r.result));
  assert.deepEqual(r.sends.map(s=>s.media),[false,true,true,true,true]);
  assert.deepEqual(r.sends.slice(1).map(s=>s.body.fileName),LISTA.map(id=>id+'.jpg'));
  assert.deepEqual(r.result.flyer_delivery,LISTA.map((id,i)=>({sent:true,id:'flyer-message-'+(i+1),flyer_id:id})));
  assert.deepEqual(r.writes.filter(w=>w.service==='operator_flyer').map(w=>w.raw_payload.flyer_id),LISTA);
});
test('flyer da lista que falha ou venceu não segura os outros nem a confirmação',async()=>{
  const flyers=LISTA.map(id=>id==='informativo'?{...flyer(id),valid_until:'2020-01-01'}:flyer(id));
  const r=await run({failMedia:'/endereco.jpg',settings:{flyers,payment:{confirmation_flyer_id:LISTA}}});
  assert.equal(r.result.ok,true,JSON.stringify(r.result));assert.equal(r.row.status,'confirmed');
  assert.deepEqual(r.sends.slice(1).map(s=>s.body.fileName),['aviso_sem_remarcacao.jpg','o_que_trazer.jpg']);
  assert.deepEqual(r.result.flyer_delivery.map(d=>d.sent),[true,false,false,true]);
  assert.match(r.result.flyer_delivery[1].error,/media timeout/);
  assert.equal(r.result.flyer_delivery[2].skipped,'inactive_or_unknown_flyer');
});
test('lista de flyers vazia é o mesmo que não ter flyer',async()=>{
  const r=await run({settings:{flyers:[FLYER],payment:{confirmation_flyer_id:[]}}});
  assert.equal(r.result.ok,true);assert.equal(r.sends.length,1);assert.equal('flyer_delivery' in r.result,false);
});
test('flyer fora da validade, de outro tenant ou inativo não sai, e a confirmação continua valendo',async()=>{
  const cases=[{...FLYER,valid_from:'2099-01-01T00:00:00-03:00'},{...FLYER,valid_until:'2020-01-01'},{...FLYER,valid_from:'amanhã'},
    {...FLYER,storage_path:'outro/flyers/aviso.jpg'},{...FLYER,storage_path:'clinic/../outro/aviso.jpg'},{...FLYER,active:false},
    {...FLYER,storage_bucket:'privado'},{...FLYER,mime_type:'application/pdf'}];
  for(const flyer of cases){
    const r=await run({settings:{flyers:[flyer],payment:{confirmation_flyer_id:'aviso_sem_remarcacao'}}});
    assert.equal(r.result.ok,true);assert.equal(r.row.status,'confirmed');assert.equal(r.sends.length,1,JSON.stringify(flyer));
    assert.equal(r.result.flyer_delivery[0].skipped,'inactive_or_unknown_flyer');
  }
});
test('falha no envio do flyer não desfaz a confirmação',async()=>{
  const r=await run({failMedia:true,settings:{flyers:[FLYER],payment:{confirmation_flyer_id:'aviso_sem_remarcacao'}}});
  assert.equal(r.result.ok,true);assert.equal(r.row.status,'confirmed');
  assert.equal(r.result.flyer_delivery[0].sent,false);assert.match(r.result.flyer_delivery[0].error,/media timeout/);
});
