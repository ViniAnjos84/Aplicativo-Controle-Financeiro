// Testes do ciclo comercial e da segurança de pagamentos com PostgreSQL 17 e sessões concorrentes, sem conexão com o Supabase hospedado.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, appendFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const dir = await mkdtemp(join(tmpdir(),'financeiro-ciclo-'));
const listener = createServer();
await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve));
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const password=randomUUID();
const server=new EmbeddedPostgres({databaseDir:join(dir,'db'),user:'postgres',password,port,persistent:false,autoRehydrateSymlinks:true,onLog:()=>{},onError:console.error});
const clients=[];
const open=async()=>{const c=new pg.Client({host:'127.0.0.1',port,user:'postgres',password,database:'postgres',connectionTimeoutMillis:5000,statement_timeout:10000}); await c.connect();clients.push(c);return c;};
const q=(c,sql,args=[])=>c.query(sql,args);
const one=async(c,sql,args=[]) => (await q(c,sql,args)).rows[0];
const count=async(c,sql,args=[])=>Number((await one(c,sql,args)).n);
const failure=(c,sql,args,expected)=>assert.rejects(q(c,sql,args),expected);
const [a,b,c,d]=Array.from({length:4},randomUUID);
const accounts=[a,b,c,d];const sessions=new Map(accounts.map(id=>[id,randomUUID()]));
const authenticate=async(conn,id,aal='aal2')=>{await q(conn,'reset role');await q(conn,"select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id,aal,session_id:sessions.get(id)})]);await q(conn,'set role authenticated');};
const addMov=(conn,id,category='Mercado',form='Pix',source=null,op=randomUUID())=>q(conn,"insert into public.movimentacoes(user_id,tipo_movimentacao,descricao,valor,categoria,forma_pagamento,fonte_pagamento,data,identificador_operacao) values($1,'saida','teste',10,$2,$3,$4,'2020-01-01',$5) returning id",[id,category,form,source,op]);
const queryAudio=(conn,id,op,ms=1000)=>one(conn,'select public.reservar_audio($1,$2,$3) resultado',[id,op,ms]);
const finishAudio=(conn,id,op,result)=>one(conn,'select public.finalizar_audio($1,$2,$3) resultado',[id,op,result]);
const current=(conn,id)=>one(conn,'select * from public.ciclos_assinatura where user_id=$1 and encerrado_em is null',[id]);
const limitPlan={valor_centavos:1000,limite_audios:1,limite_movimentacoes:1,limite_formas_adicionais:1,limite_fontes:1,limite_categorias:1,acesso_relatorios:false,tipo_suporte:'email'};

try {
  await server.initialise();
  // Compatível também com ambientes que não permitem sockets Unix.
  await appendFile(join(dir,'db','postgresql.conf'),"\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n");
  await server.start();
  const admin=await open(),u=await open(),x=await open(),y=await open();
  console.log((await one(admin,'select version()')).version);
  await q(admin,`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema security_internal;
    grant usage on schema auth,security_internal to authenticated;
    create table auth.users (id uuid primary key,raw_app_meta_data jsonb not null default '{"must_change_password":false}');
    create table auth.mfa_factors(id uuid primary key,user_id uuid,status text,factor_type text);
    create table auth.sessions(id uuid primary key,user_id uuid,factor_id uuid,aal text,not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create function security_internal.sessao_mfa_valida() returns boolean language sql stable security definer set search_path='' as $$
      select coalesce((select auth.jwt()->>'aal')='aal2' and exists(select 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id where s.id::text=(select auth.jwt()->>'session_id') and s.user_id=(select auth.uid()) and s.aal='aal2' and (s.not_after is null or s.not_after>now()) and f.status='verified' and f.factor_type='totp'),false) $$;
    create function security_internal.senha_inicial_pendente() returns boolean language sql stable security definer set search_path='' as $$ select coalesce((select (u.raw_app_meta_data->>'must_change_password')='true' from auth.users u where u.id=(select auth.uid())),true) $$;
    create table public.movimentacoes(id bigint generated always as identity primary key,user_id uuid references auth.users(id),tipo_movimentacao text not null check(tipo_movimentacao in ('entrada','saida')),descricao text not null default '',valor numeric not null check(valor>=0),categoria text not null default '',forma_pagamento text default '',fonte_pagamento text,data date not null,created_at timestamptz not null default now());
    create table public.movimentacoes_academicas(id bigint generated always as identity primary key,user_id uuid,tipo_movimentacao text,descricao text,valor numeric,categoria text,forma_pagamento text,data date);
    create table public.formas_pagamento(id bigint generated by default as identity primary key,user_id uuid not null references auth.users(id),ambiente text not null check(ambiente in ('principal','academico')),nome text not null check(length(btrim(nome)) between 1 and 100),created_at timestamptz not null default now(),unique(user_id,ambiente,nome));
    create table public.fontes_pagamento(id bigint generated by default as identity primary key,user_id uuid not null references auth.users(id),nome text not null check(length(btrim(nome)) between 1 and 100),created_at timestamptz not null default now());
    create unique index fontes_nome_unico on public.fontes_pagamento(user_id,lower(btrim(nome)));
    create table public.saldos_mensais(id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),mes_referencia date not null,saldo_inicial numeric,ignorado boolean not null default false);
    create table public.preferencias_usuario(user_id uuid primary key references auth.users(id),solicitar_saldo_inicial boolean not null default true,considerar_saldo_inicial_graficos boolean not null default true);
    create function public.sincronizar_fonte_movimentacoes() returns trigger language plpgsql set search_path='' as $$ begin
      if tg_op='UPDATE' and new.nome is distinct from old.nome then update public.movimentacoes set fonte_pagamento=new.nome where user_id=old.user_id and lower(btrim(fonte_pagamento))=lower(btrim(old.nome));
      elsif tg_op='DELETE' then update public.movimentacoes set fonte_pagamento=null where user_id=old.user_id and lower(btrim(fonte_pagamento))=lower(btrim(old.nome)); end if; return coalesce(new,old); end $$;
    create trigger sincronizar_fonte_movimentacoes after delete or update of nome on public.fontes_pagamento for each row execute function public.sincronizar_fonte_movimentacoes();
    do $$ declare t text; begin foreach t in array array['movimentacoes','formas_pagamento','fontes_pagamento','movimentacoes_academicas','saldos_mensais','preferencias_usuario'] loop
      execute format('alter table public.%I enable row level security',t);
      execute format('grant select,insert,update,delete on public.%I to authenticated',t);
      execute format('grant all on public.%I to service_role',t);
      execute format('create policy dono on public.%I for all to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id)',t);
      execute format('create policy mfa on public.%I as restrictive for all to authenticated using((select security_internal.sessao_mfa_valida()) and not (select security_internal.senha_inicial_pendente())) with check((select security_internal.sessao_mfa_valida()) and not (select security_internal.senha_inicial_pendente()))',t);
    end loop; end $$;
    grant usage,select on all sequences in schema public to authenticated,service_role;
  `);
  for(const id of accounts){const factor=randomUUID();await q(admin,'insert into auth.users(id) values($1)',[id]);await q(admin,"insert into auth.mfa_factors values($1,$2,'verified','totp')",[factor,id]);await q(admin,"insert into auth.sessions values($1,$2,$3,'aal2',null)",[sessions.get(id),id,factor]);}
  const migrations=['20261216232716_fundacao_planos_assinaturas.sql','20261216233640_controle_franquias.sql','20261216235232_regularizacao_cadastros.sql','20261217000237_ciclo_vida_assinaturas.sql','20261220163357_cortesia_assinaturas.sql'];
  for(const m of migrations)await q(admin,await readFile(new URL('../migrations/'+m,import.meta.url),'utf8'));
  const consultar=async conn=>(await one(conn,'select public.consultar_adequacao() dados')).dados;
  const cadastro=(id,resource,name)=> resource==='categorias'?one(admin,'insert into public.categorias(user_id,nome) values($1,$2) returning id',[id,name]):resource==='formas'?one(admin,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal',$2) returning id",[id,name]):one(admin,'insert into public.fontes_pagamento(user_id,nome) values($1,$2) returning id',[id,name]);

  const contrato=async id=>one(admin,'select a.*,p.codigo from public.assinaturas a join public.planos p on p.id=a.plano_id where a.user_id=$1 and a.encerrada_em is null',[id]);
  const quote=(conn,id,target=null,cond=null)=>one(conn,'select * from public.preparar_cobranca_assinatura($1,$2,$3)',[id,target,cond?JSON.stringify(cond):null]);
  const pay=(conn,s,ref=randomUUID(),amount=s.total_centavos)=>one(conn,'select public.confirmar_pagamento_assinatura($1,$2,$3) dados',[s.id,ref,amount]);
  const schedule=(conn,id,target)=>one(conn,'select public.agendar_alteracao_assinatura($1,$2) dados',[id,target]);
  const sync=conn=>one(conn,'select public.sincronizar_assinatura() id');
  const quota=async conn=>(await one(conn,'select public.consultar_franquias() dados')).dados;
  // Desloca o ciclo de teste no tempo, sem relógio privilegiado exposto pela API.
  const timeTravel=async(id,ending)=>{
    const ct=await contrato(id);
    await q(admin,"update public.assinaturas set inicio_em=clock_timestamp()+$2::interval-interval '1 month',ancora_cobranca=clock_timestamp()+$2::interval-interval '1 month',cancelamento_agendado_em=case when cancelamento_agendado_em is not null then clock_timestamp()+$2::interval end where id=$1",[ct.id,ending]);
    await q(admin,"update public.ciclos_assinatura set inicio_ciclo=clock_timestamp()+$2::interval-interval '1 month',fim_ciclo=clock_timestamp()+$2::interval where assinatura_id=$1 and encerrado_em is null",[ct.id,ending]);
  };
  await q(x,'set role service_role');await q(y,'set role service_role');
  await authenticate(u,a);
  await failure(x,'select public.preparar_cobranca_assinatura($1,$2)',[a,'plus'],/Preço ou condições/);
  await failure(u,'select public.preparar_cobranca_assinatura($1,$2)',[a,'plus'],/permission denied/);
  await failure(u,'select public.confirmar_pagamento_assinatura($1,$2,$3)',[randomUUID(),'fake',1],/permission denied/);
  await failure(u,'select public.processar_vencimentos()',[],/permission denied/);
  await failure(u,"update public.assinaturas set status='ativa'",[],/permission denied/);
  await failure(u,"insert into public.solicitacoes_assinatura(user_id) values($1)",[a],/permission denied/);
  // Preços exclusivamente de teste no PostgreSQL descartável.
  await q(admin,"update public.planos set valor_centavos=case codigo when 'plus' then 1000 when 'premium' then 2000 else valor_centavos end where codigo in ('plus','premium')");
  const free1=await current(admin,a);
  const done=randomUUID(),pending=randomUUID(),pending2=randomUUID();
  await queryAudio(x,a,done);await finishAudio(x,a,done,'interpretado');
  await queryAudio(x,a,pending);await queryAudio(x,a,pending2);
  await addMov(u,a,'');
  const expired=await quote(x,a,'plus');
  await q(admin,"update public.solicitacoes_assinatura set criada_em=clock_timestamp()-interval '30 minutes',valida_ate=clock_timestamp()-interval '15 minutes' where id=$1",[expired.id]);
  await assert.rejects(pay(x,expired),/Solicitação expirada/);
  let s=await quote(x,a,'plus');
  assert.equal(s.total_centavos,1000);assert.equal(s.credito_centavos,0);assert.equal(s.tipo,'contratacao');
  assert.equal((await contrato(a)).codigo,'gratuito');
  assert.equal(await count(u,'select count(*) n from public.solicitacoes_assinatura'),2);
  await authenticate(u,b);assert.equal(await count(u,'select count(*) n from public.solicitacoes_assinatura'),0);
  await authenticate(u,a,'aal1');assert.equal(await count(u,'select count(*) n from public.solicitacoes_assinatura'),0);
  await assert.rejects(sync(u),/Sessão não autorizada/);
  await authenticate(u,a);
  await assert.rejects(pay(x,s,randomUUID(),999),/Valor confirmado divergente/);
  const ref=randomUUID();
  const confirmations=await Promise.all([pay(x,s,ref),pay(y,s,ref)]);
  assert.equal(confirmations.filter(r=>r.dados.nova_confirmacao).length,1);
  const payed=confirmations.find(r=>r.dados.nova_confirmacao).dados;
  assert.equal(payed.nova_confirmacao,true);assert.equal((await contrato(a)).codigo,'plus');
  assert.equal((await quota(u)).audios.disponiveis,50);
  assert.equal((await current(admin,a)).audios_consumidos,0);
  assert.ok((await one(admin,'select encerrado_em from public.ciclos_assinatura where id=$1',[free1.id])).encerrado_em);
  assert.deepEqual((await pay(y,s,ref)).dados,{...payed,nova_confirmacao:false});
  await assert.rejects(pay(y,s),/outra referência/);
  console.log('OK: preços indefinidos, MFA, isolamento, autorização, contratação, pagamento divergente e idempotência');

  await queryAudio(x,a,randomUUID());
  await timeTravel(a,'15 days');
  s=await quote(x,a,'premium');
  assert.equal(s.tipo,'upgrade');assert.ok(s.credito_centavos>400&&s.credito_centavos<600);assert.equal(s.total_centavos,2000-s.credito_centavos);
  const rival=await quote(x,a,'premium');
  await assert.rejects(pay(x,s,ref),/já utilizada/);
  const [r1,r2]=await Promise.allSettled([pay(x,s),pay(y,rival)]);
  assert.equal([r1,r2].filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await contrato(a)).codigo,'premium');assert.equal((await quota(u)).audios.disponiveis,200);
  assert.equal(await count(admin,"select count(*) n from public.assinaturas where user_id=$1 and encerrada_em is null",[a]),1);
  console.log('OK: upgrade proporcional, franquia integral, concorrência e bloqueio de cobrança duplicada');

  let ct=await contrato(a);
  await assert.rejects(schedule(u,ct.id,'premium'),/downgrade permitido/);
  const oldQuote=await quote(x,a);
  await schedule(u,ct.id,'gratuito');
  assert.ok((await contrato(a)).cancelamento_agendado_em);
  assert.equal((await quota(u)).audios.disponiveis,200);
  await schedule(u,ct.id,null);
  assert.equal((await contrato(a)).cancelamento_agendado_em,null);
  await assert.rejects(pay(x,oldQuote),/assinatura alterada/);
  await schedule(u,ct.id,'plus');
  await timeTravel(a,'-1 hour'); // simula vencimento, sem alterar a revisão comercial
  assert.equal((await quota(u)).acesso_operacional,false);
  assert.equal(await count(u,'select count(*) n from public.movimentacoes'),0);
  await assert.rejects(addMov(x,a,''),/vencida/);
  await sync(u);
  ct=await contrato(a);assert.equal(ct.status,'tolerancia');assert.equal(ct.codigo,'premium');
  assert.equal(+ct.fim_tolerancia-+ct.inicio_tolerancia,72*3600*1000);
  assert.equal((await quota(u)).audios.disponiveis,200);
  await queryAudio(x,a,randomUUID());assert.equal((await quota(u)).audios.disponiveis,199);
  const previousEnd=(await current(admin,a)).fim_ciclo;
  s=await quote(x,a);
  assert.equal(s.tipo,'downgrade');assert.equal(s.total_centavos,1000);
  await pay(x,s);
  ct=await contrato(a);
  assert.equal(ct.codigo,'plus');assert.equal(ct.status,'ativa');
  assert.equal(+(await current(admin,a)).inicio_ciclo,+previousEnd);
  assert.equal((await quota(u)).audios.disponiveis,50);
  console.log('OK: agendamento/revogação, vencimento fail-closed, tolerância sem franquia nova e downgrade pago na data original');

  // Renovação normal: preço contratado preservado mesmo se catálogo mudar.
  await q(admin,"update public.planos set valor_centavos=1200 where codigo='plus'");
  s=await quote(x,a);assert.equal(s.total_centavos,1000);
  await assert.rejects(pay(x,s),/a partir do vencimento/);
  await timeTravel(a,'-1 day');
  // Proposta anterior (mesmo ciclo, só relógio simulado). Confirmação durante tolerância.
  await sync(u);const beforeRenewal=await current(admin,a);
  s=await quote(x,a);assert.equal(s.total_centavos,1000);
  await pay(x,s);
  assert.equal((await contrato(a)).id,ct.id);
  assert.equal(+(await current(admin,a)).inicio_ciclo,+beforeRenewal.fim_ciclo);
  assert.equal((await quota(u)).audios.disponiveis,50);
  const anchor=await one(admin,"select security_internal.proximo_vencimento('2027-01-31 12:00-03','2027-02-28 12:00-03') v");
  assert.equal(anchor.v.toISOString(),'2027-03-31T15:00:00.000Z');
  console.log('OK: renovação, preço contratado, confirmação antecipada rejeitada e âncora dia 31');

  // Cancelamento voluntário não tem tolerância. O saldo gratuito do mês reaparece.
  await schedule(u,ct.id,'gratuito');await timeTravel(a,'-1 minute');await sync(u);
  ct=await contrato(a);assert.equal(ct.codigo,'gratuito');assert.equal(ct.status,'ativa');
  let free=await current(admin,a);assert.equal(free.audios_consumidos,1);assert.equal(free.audios_reservados,2);
  assert.equal(free.movimentacoes_consumidas,1);
  await finishAudio(y,a,pending,'falha_tecnica');
  free=await current(admin,a);assert.equal(free.audios_reservados,1);assert.equal(free.audios_consumidos,1);
  await finishAudio(y,a,pending2,'interpretado');
  free=await current(admin,a);assert.equal(free.audios_reservados,0);assert.equal(free.audios_consumidos,2);
  assert.equal((await quota(u)).audios.disponiveis,13);
  // Uma segunda volta no mesmo mês não duplica os consumos herdados.
  s=await quote(x,a,'plus');await pay(x,s);ct=await contrato(a);
  await schedule(u,ct.id,'gratuito');await timeTravel(a,'-1 minute');await sync(u);
  assert.equal((await current(admin,a)).audios_consumidos,2);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,1);
  console.log('OK: cancelamento sem tolerância, retomada do saldo gratuito e reservas antigas reconciliadas sem duplicar');

  // Inadimplência prolongada: job processa inclusive se perdeu a janela inteira, sem apagar cadastros.
  s=await quote(x,b,'premium');await pay(x,s);
  for(let i=0;i<11;i++)await cadastro(b,'categorias','Cat '+i);
  await addMov(admin,b,'Cat 10');
  const overdue=await quote(x,b);await timeTravel(b,'-4 days');
  await authenticate(u,b);
  assert.equal((await quota(u)).acesso_operacional,false);
  const job=(await one(x,'select public.processar_vencimentos(100) n')).n;assert.ok(job>=1);
  assert.equal((await contrato(b)).codigo,'gratuito');
  assert.equal((await consultar(u)).precisa_adequacao,true);
  assert.equal(await count(admin,'select count(*) n from public.movimentacoes where user_id=$1',[b]),1);
  assert.equal(await count(u,'select count(*) n from public.movimentacoes'),0);
  await assert.rejects(pay(x,overdue),/assinatura alterada/);
  await sync(u);assert.equal((await consultar(u)).precisa_adequacao,true);
  assert.equal((await one(x,'select public.processar_vencimentos(100) n')).n,0);
  console.log('OK: job idempotente, perda da tolerância, cobrança obsoleta e regularização persistente');

  // Personalizável requer negociação completa; usuário não escolhe os próprios limites/valores.
  await assert.rejects(quote(x,c,'personalizavel'),/condições negociadas/);
  await assert.rejects(quote(x,c,'personalizavel',{...limitPlan,limite_audios:-1}),/inválidos/);
  s=await quote(x,c,'personalizavel',{...limitPlan,limite_audios:350,limite_movimentacoes:null});
  await pay(x,s);await authenticate(u,c);
  assert.equal((await quota(u)).audios.limite,350);
  assert.equal((await quota(u)).movimentacoes.limite,null);
  await authenticate(u,d);assert.equal(await count(u,'select count(*) n from public.solicitacoes_assinatura'),0);
  await failure(u,'select public.agendar_alteracao_assinatura($1,$2)',[(await contrato(c)).id,'gratuito'],/Assinatura paga ativa necessária/);
  await authenticate(u,c);await q(admin,"update auth.users set raw_app_meta_data='{\"must_change_password\":true}' where id=$1",[c]);
  await assert.rejects(sync(u),/Sessão não autorizada/);
  await assert.rejects(schedule(u,(await contrato(c)).id,'gratuito'),/Sessão não autorizada/);
  await q(admin,"update auth.users set raw_app_meta_data='{}' where id=$1",[c]);
  await q(admin,'delete from auth.sessions where user_id=$1',[c]);
  await assert.rejects(sync(u),/Sessão não autorizada/);
  await q(u,'reset role');await q(u,'set role anon');
  await failure(u,'select public.sincronizar_assinatura()',[],/permission denied/);
  await failure(u,'select * from public.solicitacoes_assinatura',[],/permission denied/);
  console.log('OK: condições negociadas, isolamento entre contas e senha inicial obrigatória');
  // Cortesia: somente proprietário, sem reiniciar ciclo/consumo, sem pagamentos.
  await q(admin,"select security_internal.atribuir_plano_administrativo($1,'premium','Teste de cortesia')",[d]);
  const preCortesia=await current(admin,d), audioAntigo=randomUUID(), audioPendente=randomUUID();
  await queryAudio(x,d,audioAntigo);await finishAudio(x,d,audioAntigo,'interpretado');
  await queryAudio(x,d,audioPendente);
  const propostaAnterior=await quote(x,d);
  await authenticate(u,d);
  await failure(u,'select security_internal.conceder_cortesia($1)',[d],/permission denied/);
  await failure(x,'select security_internal.conceder_cortesia($1)',[d],/permission denied/);
  await failure(x,"update public.assinaturas set cortesia=true where user_id=$1",[d],/permission denied/);
  await failure(u,"update public.assinaturas set cortesia=true where user_id=$1",[d],/permission denied/);
  await failure(x,'select security_internal.revogar_cortesia($1)',[d],/permission denied/);
  await failure(admin,'select security_internal.conceder_cortesia($1,now()-interval \'1 day\')',[d],/data futura/);
  await q(admin,'select security_internal.conceder_cortesia($1)',[d]);
  let cortesia=await contrato(d);
  assert.equal(cortesia.cortesia,true);assert.equal(cortesia.valor_contratado_centavos,0);assert.equal(cortesia.fim_cortesia,null);
  assert.equal((await current(admin,d)).id,preCortesia.id);assert.equal((await quota(u)).audios.disponiveis,198);
  await q(admin,'select security_internal.conceder_cortesia($1)',[d]);
  assert.equal(await count(admin,"select count(*) n from public.historico_assinaturas where user_id=$1 and tipo_evento='cortesia_concedida'",[d]),1);
  await assert.rejects(quote(x,d),/não gera cobranças/);await assert.rejects(quote(x,d,'personalizavel'),/não gera cobranças/);
  await assert.rejects(pay(x,propostaAnterior),/não aceita pagamentos/);await assert.rejects(schedule(u,cortesia.id,'gratuito'),/exclusivamente pelo administrador/);
  // A vigência e o saldo do próximo ciclo são visíveis mesmo quando o job está atrasado.
  await timeTravel(d,'-2 days');
  assert.equal((await quota(u)).acesso_operacional,true);assert.equal((await quota(u)).audios.disponiveis,200);
  const renovacoes=await Promise.all([queryAudio(x,d,randomUUID()),queryAudio(y,d,randomUUID())]);
  assert.equal(renovacoes.filter(r=>r.resultado.nova_reserva).length,2);
  const novo=await current(admin,d);
  assert.notEqual(novo.id,preCortesia.id);assert.equal(novo.audios_reservados,2);assert.equal(novo.audios_consumidos,0);
  assert.equal(await count(admin,"select count(*) n from public.historico_assinaturas where user_id=$1 and tipo_evento='cortesia_renovada'",[d]),1);
  await sync(u);assert.equal((await current(admin,d)).id,novo.id);
  await finishAudio(x,d,audioPendente,'interpretado');
  assert.equal((await current(admin,d)).audios_consumidos,0);
  assert.equal(await count(admin,"select count(*) n from public.solicitacoes_assinatura where user_id=$1 and confirmada_em is not null",[d]),0);
  // Renovação após muitos meses: apenas um período atual, sem saldo acumulado.
  await timeTravel(d,'-95 days');await sync(u);
  assert.equal((await quota(u)).audios.disponiveis,200);assert.equal((await contrato(d)).status,'ativa');
  // Prazo finito acaba imediatamente, mesmo no meio do ciclo, sem 72 horas de tolerância.
  await q(admin,"select security_internal.conceder_cortesia($1,clock_timestamp()+interval '1 day')",[d]);
  await q(admin,"update public.assinaturas set fim_cortesia=clock_timestamp()-interval '1 hour' where user_id=$1 and encerrada_em is null",[d]);
  assert.equal((await quota(u)).acesso_operacional,false);
  await one(x,'select public.processar_vencimentos(100) n');
  assert.equal((await contrato(d)).codigo,'gratuito');
  assert.equal(await count(admin,"select count(*) n from public.historico_assinaturas where user_id=$1 and tipo_evento='cortesia_expirada'",[d]),1);
  await q(admin,"select security_internal.atribuir_plano_administrativo($1,'premium','Nova cortesia')",[d]);
  await q(admin,'select security_internal.conceder_cortesia($1)',[d]);
  await q(admin,"select security_internal.revogar_cortesia($1,'Teste de revogação')",[d]);
  assert.equal((await contrato(d)).codigo,'gratuito');
  assert.equal(await count(admin,"select count(*) n from public.historico_assinaturas where user_id=$1 and tipo_evento='cortesia_revogada'",[d]),1);
  console.log('OK: cortesia permanente e temporária, privilégios, preservação do consumo, renovação concorrente, expiração e revogação sem cobranças');
  console.log('Todos os testes de ciclo comercial passaram.');
} finally {
  await Promise.allSettled(clients.map(c=>c.end()));
  await server.stop().catch(()=>{});
  await rm(dir,{recursive:true,force:true});
}
