// Teste de navegador isolado. Nenhuma requisição é enviada ao Supabase real.
// O servidor local substitui somente a biblioteca Supabase pelo cliente fictício.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const fixture=function(scenario){
 const user={id:'11111111-1111-4111-8111-111111111111',email:'teste@example.invalid',app_metadata:{}};
 const id='22222222-2222-4222-8222-222222222222';
 const mk=(codigo,nome,extras)=>({id:'plano-'+codigo,codigo,nome,versao:1,vigente:true,duracao_max_audio_segundos:30,...extras});
 const catalog=[
  mk('gratuito','Gratuito',{valor_centavos:0,limite_audios:15,limite_movimentacoes:100,limite_formas_adicionais:1,limite_fontes:5,limite_categorias:10,acesso_relatorios:false,tipo_suporte:'email'}),
  mk('plus','Plus',{valor_centavos:1000,limite_audios:50,limite_movimentacoes:null,limite_formas_adicionais:5,limite_fontes:10,limite_categorias:25,acesso_relatorios:true,tipo_suporte:'email'}),
  mk('premium','Premium',{valor_centavos:2000,limite_audios:200,limite_movimentacoes:null,limite_formas_adicionais:null,limite_fontes:null,limite_categorias:null,acesso_relatorios:true,tipo_suporte:'whatsapp'}),
  mk('personalizavel','Personalizável',{valor_centavos:null,limite_audios:null,limite_movimentacoes:null,limite_formas_adicionais:null,limite_fontes:null,limite_categorias:null,acesso_relatorios:null,tipo_suporte:null})
 ];
 const selected=['premium','tolerancia','cortesia','cortesia-temporaria'].includes(scenario)?catalog[2]:catalog[0];
 const contrato={...selected,id,plano_id:selected.id,status:scenario==='tolerancia'?'tolerancia':'ativa',tipo_ciclo:selected.codigo==='gratuito'?'calendario':'assinatura',
  valor_contratado_centavos:scenario.startsWith('cortesia')?0:selected.valor_centavos,cortesia:scenario.startsWith('cortesia'),fim_cortesia:scenario==='cortesia-temporaria'?new Date(Date.now()+3600000).toISOString():null,plano_agendado_id:null,cancelamento_agendado_em:null,fim_tolerancia:new Date(Date.now()+86400000).toISOString()};
 const cats=[{id:'cat-1',nome:'Mercado',ativo:true},{id:'cat-2',nome:'Saúde',ativo:true},{id:'cat-3',nome:'antiga categoria',ativo:false}];
 if(scenario==='pendente')for(let i=0;i<10;i++)cats.push({id:'cat-'+(i+4),nome:'Categoria '+(i+1),ativo:true});
 if(scenario==='limite')for(let i=0;i<8;i++)cats.push({id:'cat-'+(i+4),nome:'Categoria '+(i+1),ativo:true});
 const formas=[{id:'9007199254740993',nome:'Minha forma',ativo:true},{id:'9007199254740994',nome:'Forma antiga',ativo:scenario==='pendente'}];
 const fontes=[{id:'9007199254740995',nome:'Salário',ativo:true},{id:'9007199254740996',nome:'Fonte antiga',ativo:false}];
 const movs=[{id:1,tipo_movimentacao:'saida',descricao:'Teste',valor:12.5,categoria:'antiga categoria',forma_pagamento:'forma antiga',fonte_pagamento:'fonte antiga',data:new Date().toISOString().slice(0,10)}];
 const partes=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'numeric',timeZone:'America/Sao_Paulo'}).formatToParts(new Date());
 const ano=Number(partes.find(p=>p.type==='year').value),mes=Number(partes.find(p=>p.type==='month').value);
 const fim=contrato.tipo_ciclo==='calendario'?new Date(Date.UTC(ano,mes,1,3)).toISOString():new Date(Date.now()+86400000*20).toISOString();
 const inicio=contrato.tipo_ciclo==='calendario'?new Date(Date.UTC(ano,mes-1,1,3)).toISOString():new Date(Date.now()-86400000*10).toISOString();
 if(contrato.tipo_ciclo==='calendario')for(const p of catalog)if(['plus','premium'].includes(p.codigo))p.valor_centavos=null;
 const state={contrato,cats,formas,fontes,movs,calls:[],falha:scenario==='erro',movConsumo:scenario==='limite'?100:8,audioConsumo:scenario==='limite'?15:2,ultimoPayload:null,ultimoRegular:null,logout:false,factors:[{id:'fator-teste',status:'verified'},{id:'fator-reserva',status:'verified'}]};
 window.__fixture=state;
 function grupo(cadastros,limite){const ativas=cadastros.filter(c=>c.ativo).length;return {limite,ativas,excedentes:limite===null?0:Math.max(0,ativas-limite),cadastros}}
 function adequacao(){const categorias=grupo(cats,contrato.limite_categorias),formas_adicionais=grupo(formas,contrato.limite_formas_adicionais),fontesG=grupo(fontes,contrato.limite_fontes);return {assinatura_id:id,plano_id:contrato.plano_id,categorias,formas_adicionais,fontes:fontesG,precisa_adequacao:[categorias,formas_adicionais,fontesG].some(g=>g.excedentes>0)}}
 function franquias(){const a=adequacao();return {plano_id:contrato.plano_id,status:contrato.status,inicio_ciclo:inicio,fim_ciclo:fim,ciclo_valido:true,precisa_adequacao:a.precisa_adequacao,acesso_operacional:!a.precisa_adequacao,acesso_relatorios:contrato.acesso_relatorios&&!a.precisa_adequacao,duracao_max_audio_segundos:30,
  audios:{limite:contrato.limite_audios,consumidos:state.audioConsumo,reservados:0,disponiveis:contrato.limite_audios===null?null:contrato.limite_audios-state.audioConsumo},movimentacoes:{limite:contrato.limite_movimentacoes,consumidas:state.movConsumo,disponiveis:contrato.limite_movimentacoes===null?null:contrato.limite_movimentacoes-state.movConsumo},
  categorias:a.categorias,formas_adicionais:a.formas_adicionais,fontes:a.fontes}}
 const ok=data=>({data,error:null}),err=message=>({data:null,error:{message}});
 const client={
  auth:{getSession:async()=>ok({session:state.logout?null:{user}}),getUser:async()=>ok({user:state.logout?null:user}),onAuthStateChange:cb=>{state.authCb=cb},mfa:{getAuthenticatorAssuranceLevel:async()=>ok({currentLevel:'aal2'}),listFactors:async()=>ok({totp:state.factors.filter(f=>f.status==='verified'),all:state.factors}),enroll:async({friendlyName})=>{state.calls.push('mfa:enroll');const f={id:'fator-novo',status:'unverified',factor_type:'totp',friendly_name:friendlyName};state.factors.push(f);return ok({id:f.id,totp:{qr_code:'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22/%3E',secret:'SEGREDO-FICTICIO'}})},challengeAndVerify:async({factorId,code})=>{state.calls.push('mfa:verify');const f=state.factors.find(f=>f.id===factorId);if(!f||code!=='123456')return err('Código inválido');f.status='verified';return ok({})},unenroll:async({factorId})=>{state.calls.push('mfa:unenroll');state.factors=state.factors.filter(f=>f.id!==factorId);return ok({})}},signOut:async()=>{state.logout=true;state.authCb?.('SIGNED_OUT');return ok({})}},
  async rpc(name,p={}){
   state.calls.push('rpc:'+name);
   if(name==='sincronizar_assinatura')return state.falha?err('Falha simulada'):ok(id);
   if(name==='consultar_franquias')return ok(franquias());
   if(name==='consultar_adequacao')return ok(adequacao());
   if(name==='regularizar_cadastros'){
    state.ultimoRegular=p;
    for(const [arr,ids] of [[cats,p.p_categorias],[formas,p.p_formas],[fontes,p.p_fontes]])if(ids!==null)for(const c of arr)if(c.ativo&&!ids.includes(c.id))c.ativo=false;
    return ok({regularizado:true});
   }
   if(name==='reativar_cadastro'){const arr=p.p_recurso==='categorias'?cats:p.p_recurso==='formas_adicionais'?formas:fontes;arr.find(c=>c.id===p.p_cadastro_id).ativo=true;return ok({reativado:true})}
   if(name==='agendar_alteracao_assinatura'){contrato.cancelamento_agendado_em=p.p_destino==='gratuito'?fim:null;contrato.plano_agendado_id=p.p_destino?'plano-'+p.p_destino:null;return ok({alterado:true})}
   return err('RPC inesperada '+name);
  },
  from(table){
   let op='select',payload=null,single=false,filters={};
   const q={select(){return q},eq(k,v){filters[k]=v;return q},is(){return q},order(){return q},range(){return q},gte(){return q},lte(){return q},in(){return q},single(){single=true;return q},maybeSingle(){single=true;return q},
    insert(p){op='insert';payload=p;return q},update(p){op='update';payload=p;return q},delete(){op='delete';return q},upsert(p){op='upsert';payload=p;return q},
    then(resolve,reject){try{
     state.calls.push(table+':'+op);let v;
     if(table==='assinaturas')v=contrato;
     else if(table==='planos')v=catalog;
     else if(table==='movimentacoes'){if(op==='select')v=state.movs;else{state.ultimoPayload=payload;if(op==='insert'){state.movConsumo++;state.movs.push({id:2,...payload})}else if(op==='update')Object.assign(state.movs.find(m=>String(m.id)===String(filters.id)),payload);v=[{id:1}]}}
     else if(table==='preferencias_usuario')v={solicitar_saldo_inicial:false,considerar_saldo_inicial_graficos:false};
     else if(table==='saldos_mensais')v=[];
     else {const arr=table==='categorias'?cats:table==='formas_pagamento'?formas:fontes;if(op==='insert'){arr.push({id:'novo-'+arr.length,nome:payload.nome,ativo:true})}else if(op==='update'){arr.find(c=>c.id===filters.id).nome=payload.nome}else if(op==='delete'){arr.splice(arr.findIndex(c=>c.id===filters.id),1)}v=op==='select'?arr:[{id:'novo'}]}
     return Promise.resolve(ok(v)).then(resolve,reject);
    }catch(e){return Promise.reject(e).then(resolve,reject)}}
   };return q;
  }
 };
 window.supabase={createClient:()=>client};
};
async function run(){
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname==='/fixture.js'){res.setHeader('Content-Type','application/javascript');res.end('/* Cliente de teste injetado antes da abertura. */');return}
  const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}
  try{let content=await fs.readFile(file);
   if(file.endsWith('index.html'))content=content.toString().replace(/<script src="js\/vendor\/supabase\.js"[^>]*><\/script>/,'<script src="/fixture.js"></script>');
   res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html; charset=utf-8':'application/octet-stream');res.end(content);
  }catch{res.writeHead(404).end()}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']}).catch(async e=>{await new Promise(r=>server.close(r));throw e});
 const pages=[];
 async function abrir(scenario,hash='#planos',width=390){
  const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'});
  await context.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
  await context.addInitScript(fixture,scenario);
  const p=await context.newPage();pages.push(p);
  p.on('pageerror',e=>{console.error('Erro JS',scenario,e.message);process.exitCode=1});
  p.on('dialog',d=>{console.error('Diálogo nativo inesperado:',scenario,d.type());process.exitCode=1;void d.dismiss()});
  await p.goto(base+'/'+hash);
  return p;
 }
 const visible=async(p,s)=>p.locator(s).waitFor({state:'visible',timeout:6000});
 const hidden=async(p,s)=>p.locator(s).waitFor({state:'hidden',timeout:6000});
 try{
  const p=await abrir('gratuito');await visible(p,'#planos-page');
  assert.equal(await p.locator('#plano-atual-nome').textContent(),'Gratuito');
  assert.equal(await p.locator('#planos-grid article').count(),4);
  assert.equal(await p.locator('#plano-uso-titulo').textContent(),'Seus limites de uso');
  assert.match(await p.locator('#planos-grid article').first().innerText(),/15 áudios por mês/);
  assert.match(await p.locator('#plano-atual-ciclo').textContent(),/dia 1 de cada mês/);
  assert.equal(await p.locator('#plano-atual-aviso').isHidden(),true);
  assert.doesNotMatch(await p.locator('#planos-page').innerText(),/franquia/i);
  assert.match(await p.locator('#plano-uso-grid').innerText(),/2 \/ 15/);
  assert.match(await p.locator('#plano-uso-grid').innerText(),/8 \/ 100/);
  assert.equal(await p.locator('#planos-grid button:enabled').count(),0);
  assert.equal(await p.evaluate(()=>__fixture.calls[0]),'rpc:sincronizar_assinatura');
  assert.ok(await p.evaluate(()=>__fixture.calls.indexOf('rpc:consultar_franquias')<__fixture.calls.indexOf('movimentacoes:select')));
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.STAGE5_SCREENSHOTS)await p.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/planos-mobile.png',fullPage:true});
  await p.evaluate(()=>{location.hash='configuracoes'});await visible(p,'#categorias-settings');
  assert.match(await p.locator('#lista-categorias').innerText(),/Bloqueado/);
  for(const lista of ['#lista-categorias','#lista-fontes']){
   assert.ok(await p.locator(lista).evaluate(el=>el.nextElementSibling.getBoundingClientRect().top-el.getBoundingClientRect().bottom>=11));
  }
  await p.locator('#lista-categorias li').filter({hasText:'antiga categoria'}).getByRole('button',{name:'Reativar'}).click();
  await visible(p,'#app-dialog');
  await p.locator('#app-dialog-confirm').click();
  await p.waitForFunction(()=>__fixture.cats.find(c=>c.id==='cat-3').ativo);
  await p.waitForFunction(()=>document.querySelector('#categorias-contagem').textContent==='3 / 10 ativos');
  const mercado=p.locator('#lista-categorias li').filter({hasText:'Mercado'});
  await mercado.getByRole('button',{name:'Excluir'}).click();await visible(p,'#app-dialog');
  assert.match(await p.locator('#app-dialog-message').textContent(),/registros e valores serão preservados/);
  assert.equal(await p.locator('#app-dialog-cancel').evaluate(b=>document.activeElement===b),true);
  assert.equal(await p.locator('#app-dialog').evaluate(d=>d.getBoundingClientRect().width<=innerWidth),true);
  if(process.env.STAGE5_SCREENSHOTS)await p.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/confirmacao-exclusao-mobile.png'});
  await p.locator('#app-dialog-cancel').click();await hidden(p,'#app-dialog');
  assert.equal(await p.evaluate(()=>__fixture.calls.includes('categorias:delete')),false);
  await mercado.getByRole('button',{name:'Renomear'}).click();await visible(p,'#app-dialog');
  await p.locator('#app-dialog-input').fill('');await p.locator('#app-dialog-confirm').click();
  assert.match(await p.locator('#app-dialog-error').textContent(),/Informe um nome/);
  await p.locator('#app-dialog-input').fill('Saúde');await p.locator('#app-dialog-confirm').click();
  assert.match(await p.locator('#app-dialog-error').textContent(),/já está cadastrado/);
  assert.equal(await p.evaluate(()=>__fixture.calls.includes('categorias:update')),false);
  await p.locator('#app-dialog-input').fill('Supermercado');
  if(process.env.STAGE5_SCREENSHOTS)await p.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/renomear-mobile.png'});
  await p.locator('#app-dialog-confirm').click();await hidden(p,'#app-dialog');
  await p.waitForFunction(()=>document.querySelector('#lista-categorias').textContent.includes('Supermercado'));
  for(const [lista,nome,tabela] of [['#lista-categorias','Supermercado','categorias'],['#lista-pagamentos','Minha forma','formas_pagamento'],['#lista-fontes','Salário','fontes_pagamento']]){
   const item=p.locator(lista+' li').filter({hasText:nome});
   await item.getByRole('button',{name:'Excluir'}).click();await visible(p,'#app-dialog');
   await p.keyboard.press('Escape');await hidden(p,'#app-dialog');
   assert.equal(await p.evaluate(t=>__fixture.calls.includes(t+':delete'),tabela),false);
   await item.getByRole('button',{name:'Excluir'}).click();await visible(p,'#app-dialog');
   await p.locator('#app-dialog-confirm').click();
   await item.waitFor({state:'hidden',timeout:6000});
   assert.equal(await p.evaluate(t=>__fixture.calls.includes(t+':delete'),tabela),true);
  }
  await p.locator('#backup-mfa-list button').last().click();await visible(p,'#app-dialog');
  await p.locator('#app-dialog-cancel').click();await hidden(p,'#app-dialog');
  assert.equal(await p.evaluate(()=>__fixture.calls.includes('mfa:unenroll')),false);
  await p.locator('#backup-mfa-list button').last().click();await visible(p,'#app-dialog');
  await p.locator('#app-dialog-confirm').click();
  await p.waitForFunction(()=>__fixture.factors.length===1);
  await p.waitForFunction(()=>document.querySelectorAll('#backup-mfa-list button').length===1);
  assert.equal(await p.locator('#backup-mfa-list button').isDisabled(),true);
  await visible(p,'#movimentacao-feedback-dialog');
  assert.equal(await p.locator('#movimentacao-feedback-titulo').textContent(),'Autenticador removido');
  assert.equal(await p.locator('#backup-mfa-message').textContent(),'');
  await p.locator('#movimentacao-feedback-ok').click();await hidden(p,'#movimentacao-feedback-dialog');
  await p.locator('#backup-mfa-start').click();await visible(p,'#backup-mfa-enroll');
  await p.locator('#backup-mfa-code').fill('000000');await p.locator('#backup-mfa-verify').click();
  await p.waitForFunction(()=>document.querySelector('#backup-mfa-message').textContent.includes('Código inválido'));
  assert.equal(await p.locator('#movimentacao-feedback-dialog').isHidden(),true);
  await p.locator('#backup-mfa-code').fill('123456');await p.locator('#backup-mfa-verify').click();
  await visible(p,'#movimentacao-feedback-dialog');
  assert.equal(await p.locator('#movimentacao-feedback-titulo').textContent(),'Autenticador adicionado');
  assert.equal(await p.locator('#backup-mfa-message').textContent(),'');
  assert.equal(await p.locator('#backup-mfa-list button').count(),2);
  await p.locator('#movimentacao-feedback-ok').click();await hidden(p,'#movimentacao-feedback-dialog');
  await p.locator('.account-extra summary').click();
  assert.ok(await p.locator('.account-extra div').evaluate(div=>div.querySelector('button').getBoundingClientRect().top-div.querySelector('p').getBoundingClientRect().bottom>=9));
  console.log('OK: modais de cadastros e MFA; cancelamento, Escape, validação, confirmação e último fator protegido; sucesso de cadastro e remoção e espaçamento da conta');
  await p.evaluate(()=>{location.hash='resumo'});await visible(p,'#resumo');
  await p.locator('#resumo [data-add]').first().click();await visible(p,'#entry-dialog');
  assert.equal(await p.locator('[name="forma_pagamento"] option').filter({hasText:'Forma antiga'}).count(),0);
  await p.locator('#entry-cancel').click();
  await p.evaluate(()=>abrirFormulario('1'));await visible(p,'#entry-dialog');
  assert.equal(await p.locator('[name="forma_pagamento"]').inputValue(),'forma antiga');
  assert.equal(await p.locator('[name="fonte_pagamento"]').inputValue(),'fonte antiga');
  await p.locator('[name="descricao"]').fill('Editado');await p.locator('#entry-save').click();await hidden(p,'#entry-dialog');
  assert.equal(await p.evaluate(()=>Object.hasOwn(__fixture.ultimoPayload,'forma_pagamento')),false);
  assert.equal(await p.evaluate(()=>Object.hasOwn(__fixture.ultimoPayload,'fonte_pagamento')),false);
  await p.evaluate(()=>{location.hash='relatorios'});await visible(p,'#relatorios-planos');
  console.log('OK: catálogo real da sessão simulada, franquias, reativação, opções ativas, edição histórica e relatórios');

  const l=await abrir('limite','#resumo');await visible(l,'#resumo');
  await l.locator('#resumo [data-add]').first().click();await visible(l,'#assinatura-limite-dialog');
  assert.match(await l.locator('#assinatura-limite-texto').textContent(),/limite de 100 movimentações/);
  assert.doesNotMatch(await l.locator('#assinatura-limite-texto').textContent(),/franquia/i);
  await l.locator('#assinatura-limite-fechar').click();
  await l.locator('#audio-fab').click();await visible(l,'#assinatura-limite-dialog');
  await l.locator('#assinatura-limite-fechar').click();
  await l.evaluate(()=>abrirFormulario('1'));await visible(l,'#entry-dialog');
  await l.locator('#categoria-alternar').click();await visible(l,'#assinatura-limite-dialog');
  await l.locator('#assinatura-limite-fechar').click();await l.locator('#entry-cancel').click();
  await l.evaluate(()=>{location.hash='configuracoes'});await visible(l,'#categorias-settings');
  assert.equal(await l.locator('#form-categoria button').isDisabled(),true);
  assert.equal(await l.locator('#form-pagamento button').isDisabled(),true);
  console.log('OK: limites de movimentações, áudio e cadastros; edição permanece disponível');

  const x=await abrir('pendente','#resumo');await visible(x,'#assinatura-bloqueio');
  assert.equal(await x.locator('#dashboard').isHidden(),true);
  assert.equal(await x.evaluate(()=>__fixture.calls.some(c=>c==='movimentacoes:select')),false);
  await x.keyboard.press('Escape');assert.equal(await x.locator('#assinatura-bloqueio').isVisible(),true);
  assert.equal(await x.locator('#assinatura-regularizar').isDisabled(),true);
  if(process.env.STAGE5_SCREENSHOTS)await x.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/regularizacao-mobile.png'});
  await x.reload();await visible(x,'#assinatura-bloqueio');
  const boxes=x.locator('[data-grupo="categorias"] input');
  for(let i=0;i<10;i++)await boxes.nth(i).check();
  assert.equal(await boxes.nth(10).isDisabled(),true);
  assert.match(await x.locator('[data-grupo="categorias"] [data-selecao-contagem]').textContent(),/Limite atingido/);
  const bloqueado=await boxes.nth(10).evaluate(el=>getComputedStyle(el.parentElement).backgroundColor);
  const escolhido=await boxes.first().evaluate(el=>getComputedStyle(el.parentElement).backgroundColor);
  assert.notEqual(bloqueado,escolhido);
  assert.equal(await boxes.nth(10).evaluate(el=>getComputedStyle(el.parentElement).cursor),'not-allowed');
  await boxes.first().uncheck();
  assert.equal(await boxes.nth(10).isEnabled(),true);
  await boxes.first().check();
  assert.equal(await boxes.nth(10).isDisabled(),true);
  if(process.env.STAGE5_SCREENSHOTS)await x.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/regularizacao-limite-mobile.png'});
  await x.locator('[data-grupo="formas_adicionais"] input').first().check();
  assert.equal(await x.locator('#assinatura-regularizar').isEnabled(),true);
  await x.locator('#assinatura-regularizar').click();await hidden(x,'#assinatura-bloqueio');await visible(x,'#resumo');
  assert.equal(await x.evaluate(()=>__fixture.ultimoRegular.p_formas[0]),'9007199254740993');
  assert.equal(await x.evaluate(()=>__fixture.ultimoRegular.p_fontes),null);
  assert.equal(await x.evaluate(()=>__fixture.ultimoRegular.p_categorias.length),10);
  console.log('OK: bloqueio antes das finanças, Escape, reload, seleção exata, bigint sem perda e retomada');

  const e=await abrir('erro','#resumo');await visible(e,'#assinatura-bloqueio');
  assert.equal(await e.evaluate(()=>__fixture.calls.includes('movimentacoes:select')),false);
  assert.equal(await e.locator('#assinatura-regularizar').isHidden(),true);
  await e.evaluate(()=>{__fixture.falha=false});await e.locator('#assinatura-tentar').click();
  await hidden(e,'#assinatura-bloqueio');await visible(e,'#resumo');
  await e.evaluate(async()=>{__fixture.contrato.limite_categorias=1;await atualizarEstadoAssinatura({forcar:true})});
  await visible(e,'#assinatura-bloqueio');
  assert.equal(await e.locator('#dashboard').isHidden(),true);
  await e.locator('#assinatura-sair').click();await hidden(e,'#assinatura-bloqueio');await visible(e,'#login-screen');
  assert.equal(await e.evaluate(()=>__fixture.logout),true);
  console.log('OK: falha de consulta bloqueia o acesso; retry restaura, revisão em sessão ativa e logout')

  const pr=await abrir('premium','#planos',1280);await visible(pr,'#planos-page');
  assert.equal(await pr.locator('#plano-atual-nome').textContent(),'Premium');
  assert.match(await pr.locator('#plano-uso-grid').innerText(),/∞/);
  if(process.env.STAGE5_SCREENSHOTS)await pr.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/planos-desktop.png',fullPage:true});
  await pr.getByRole('button',{name:'Agendar mudança'}).click();await visible(pr,'#app-dialog');
  if(process.env.STAGE5_SCREENSHOTS)await pr.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/agendar-desktop.png'});
  await pr.locator('#app-dialog-cancel').click();await hidden(pr,'#app-dialog');
  assert.equal(await pr.evaluate(()=>__fixture.calls.includes('rpc:agendar_alteracao_assinatura')),false);
  await pr.getByRole('button',{name:'Agendar mudança'}).click();await visible(pr,'#app-dialog');
  await pr.locator('#app-dialog-confirm').click();await pr.waitForFunction(()=>document.querySelector('#plano-atual-aviso').textContent.includes('Plus'));
  await visible(pr,'#movimentacao-feedback-dialog');assert.match(await pr.locator('#movimentacao-feedback-titulo').textContent(),/Mudança solicitada/);
  assert.equal(await pr.locator('#plano-atual-ciclo').isHidden(),true);
  assert.equal(await pr.locator('#plano-feedback').textContent(),'');
  await pr.locator('#movimentacao-feedback-ok').click();await hidden(pr,'#movimentacao-feedback-dialog');
  await pr.getByRole('button',{name:'Revogar alteração'}).click();await visible(pr,'#app-dialog');
  await pr.locator('#app-dialog-confirm').click();await pr.waitForFunction(()=>document.querySelector('#plano-atual-aviso').hidden);
  await visible(pr,'#movimentacao-feedback-dialog');assert.equal(await pr.locator('#movimentacao-feedback-titulo').textContent(),'Revogação solicitada');
  assert.equal(await pr.locator('#plano-atual-ciclo').isVisible(),true);
  assert.match(await pr.locator('#plano-atual-ciclo').textContent(),/Próxima renovação/);
  if(process.env.STAGE5_SCREENSHOTS)await pr.screenshot({path:process.env.STAGE5_SCREENSHOTS+'/revogacao-sucesso.png'});
  await pr.locator('#movimentacao-feedback-ok').click();await hidden(pr,'#movimentacao-feedback-dialog');
  await pr.getByRole('button',{name:'Cancelar renovação'}).click();await visible(pr,'#app-dialog');
  assert.match(await pr.locator('#app-dialog-message').textContent(),/Você manterá o plano atual até/);
  await pr.locator('#app-dialog-cancel').click();await hidden(pr,'#app-dialog');
  assert.equal(await pr.evaluate(()=>__fixture.contrato.cancelamento_agendado_em),null);
  await pr.getByRole('button',{name:'Cancelar renovação'}).click();await visible(pr,'#app-dialog');
  await pr.locator('#app-dialog-confirm').click();await pr.waitForFunction(()=>document.querySelector('#plano-atual-aviso').textContent.includes('Gratuito'));
  await visible(pr,'#movimentacao-feedback-dialog');assert.equal(await pr.locator('#movimentacao-feedback-titulo').textContent(),'Cancelamento solicitado');
  assert.equal(await pr.locator('#plano-atual-ciclo').isHidden(),true);
  assert.equal(await pr.locator('#plano-atual-ciclo').textContent(),'');
  assert.match(await pr.locator('#plano-atual-aviso').textContent(),/não será renovada/);
  assert.equal(await pr.locator('#plano-uso-periodo').textContent().then(v=>v.includes('Renova em')),false);
  assert.equal(await pr.evaluate(()=>__fixture.contrato.plano_agendado_id),'plano-gratuito');
  await pr.locator('#movimentacao-feedback-ok').click();await hidden(pr,'#movimentacao-feedback-dialog');
  const t=await abrir('tolerancia','#planos');await visible(t,'#planos-page');
  assert.match(await t.locator('#plano-atual-tag').textContent(),/tolerância/);
  assert.match(await t.locator('#plano-uso-periodo').textContent(),/aguardando pagamento/);
  assert.equal(await t.locator('#plano-atual-ciclo').isHidden(),true);
  console.log('OK: assinatura paga, mudança agendada, revogação, cancelamento e tolerância');
  const co=await abrir('cortesia','#planos');await visible(co,'#planos-page');
  assert.equal(await co.locator('#plano-atual-nome').textContent(),'Premium — Cortesia');
  assert.match(await co.locator('#plano-atual-ciclo').textContent(),/Cortesia sem prazo de expiração/);
  assert.match(await co.locator('#plano-atual-ciclo').textContent(),/Sem cobrança/);
  assert.equal(await co.locator('#plano-gestao').isHidden(),true);
  assert.equal(await co.getByRole('button',{name:'Cancelar renovação'}).count(),0);
  assert.equal(await co.getByRole('button',{name:'Agendar mudança'}).count(),0);
  assert.equal(await co.getByRole('button',{name:'Mudar para Gratuito'}).count(),0);
  assert.match(await co.locator('.plano-card[data-atual="true"] .plano-preco').textContent(),/Cortesia/);
  const cot=await abrir('cortesia-temporaria','#planos');await visible(cot,'#planos-page');
  assert.match(await cot.locator('#plano-atual-ciclo').textContent(),/Cortesia até/);
  assert.equal(await cot.locator('#plano-gestao').isHidden(),true);
  console.log('OK: cortesia permanente e temporária, sem ações comerciais');
  const antes=await pr.evaluate(()=>__fixture.calls.filter(c=>c==='rpc:agendar_alteracao_assinatura').length);
  await pr.getByRole('button',{name:'Revogar alteração'}).click();await visible(pr,'#app-dialog');
  await pr.evaluate(()=>limparDadosMfa());await hidden(pr,'#app-dialog');
  assert.equal(await pr.evaluate(()=>__fixture.calls.filter(c=>c==='rpc:agendar_alteracao_assinatura').length),antes);
  console.log('OK: confirmação pendente invalidada na troca de sessão');
  const w=await abrir('pwa','#configuracoes');await visible(w,'#pwa-update');
  await w.locator('#pwa-update').click();await visible(w,'#app-dialog');
  await w.locator('#app-dialog-cancel').click();await hidden(w,'#app-dialog');
  assert.equal(await w.evaluate(()=>__fixture.calls.includes('pwa:PWA_SKIP_WAITING')),false);
  await w.locator('#pwa-update').click();await visible(w,'#app-dialog');
  await w.locator('#app-dialog-confirm').click();await w.waitForFunction(()=>__fixture.calls.includes('pwa:PWA_SKIP_WAITING'));
  console.log('OK: atualização PWA solicitada apenas após confirmar');
 }finally{await browser.close();await new Promise(r=>server.close(r))}
}
run().catch(e=>{console.error(e);process.exitCode=1});
