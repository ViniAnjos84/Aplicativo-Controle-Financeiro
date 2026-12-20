// Testes da adequação obrigatória de cadastros com PostgreSQL 17 e sessões concorrentes, sem conexão com o Supabase hospedado.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, appendFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const dir = await mkdtemp(join(tmpdir(),'financeiro-adequacao-'));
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
const custom=(conn,id,overrides={})=>q(conn,"select security_internal.atribuir_plano_administrativo($1,'personalizavel','teste local',$2::jsonb)",[id,JSON.stringify({...limitPlan,...overrides})]);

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
  const migrations=['20261216232716_fundacao_planos_assinaturas.sql','20261216233640_controle_franquias.sql','20261216235232_regularizacao_cadastros.sql'];
  for(const m of migrations)await q(admin,await readFile(new URL('../migrations/'+m,import.meta.url),'utf8'));
  const assign=(id,plano)=>q(admin,'select security_internal.atribuir_plano_administrativo($1,$2,\'teste local\')',[id,plano]);
  const assinatura=async id=>(await one(admin,'select id from public.assinaturas where user_id=$1 and encerrada_em is null',[id])).id;
  const consultar=async conn=>(await one(conn,'select public.consultar_adequacao() dados')).dados;
  const regular=(conn,id,cat,form,fonte)=>one(conn,'select public.regularizar_cadastros($1,$2::uuid[],$3::bigint[],$4::bigint[]) dados',[id,cat,form,fonte]);
  const reativar=(conn,id,recurso,cadastro)=>one(conn,'select public.reativar_cadastro($1,$2,$3) dados',[id,recurso,cadastro]);
  const cadastro=(id,resource,name)=> resource==='categorias'?one(admin,'insert into public.categorias(user_id,nome) values($1,$2) returning id',[id,name]):resource==='formas'?one(admin,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal',$2) returning id",[id,name]):one(admin,'insert into public.fontes_pagamento(user_id,nome) values($1,$2) returning id',[id,name]);
  const ids=(data)=>data.cadastros.filter(c=>c.ativo).map(c=>c.id);
  const ativo=async (table,id)=> (await one(admin,`select ativo from public.${table} where id=$1`,[id])).ativo;
  const historically=(id)=>one(admin,'select categoria,forma_pagamento,fonte_pagamento,valor from public.movimentacoes where id=$1',[id]);

  // Preparação: um usuário Premium tem registros que excedem o Gratuito após downgrade administrativo.
  for(const id of accounts)await assign(id,'premium');
  for(let i=1;i<=13;i++)await cadastro(a,'categorias','Categoria '+String(i).padStart(2,'0'));
  for(let i=1;i<=3;i++)await cadastro(a,'formas','Forma '+i);
  for(let i=1;i<=7;i++)await cadastro(a,'fontes','Fonte '+i);
  const previamenteBloqueado=(await one(admin,"select id from public.categorias where user_id=$1 and nome='Categoria 13'",[a])).id;
  await q(admin,'update public.categorias set ativo=false where id=$1',[previamenteBloqueado]);
  const historico=(await addMov(admin,a,'Categoria 12','Forma 3','Fonte 7')).rows[0].id;
  const credito=(await addMov(admin,a,'Categoria 12','Crédito',null)).rows[0].id;
  await q(admin,"insert into public.saldos_mensais(user_id,mes_referencia,saldo_inicial) values($1,'2026-12-01',50)",[a]);
  await q(admin,'insert into public.preferencias_usuario(user_id) values($1)',[a]);
  const academia=(await one(admin,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'academico','Acad 1') returning id",[a])).id;
  await q(admin,"insert into public.movimentacoes_academicas(user_id,tipo_movimentacao,descricao,valor,categoria,forma_pagamento,data) values($1,'saida','acad',5,'Categoria 12','Acad 1',current_date)",[a]);
  const outro=(await cadastro(b,'categorias','Categoria de outra pessoa')).id;
  const reserva=randomUUID();await q(x,'set role service_role');await queryAudio(x,a,reserva);
  const cicloReserva=(await current(admin,a)).id;
  await assign(a,'gratuito');const ass=await assinatura(a);
  await authenticate(u,a);
  let dados=await consultar(u);assert.equal(dados.precisa_adequacao,true);assert.equal(dados.categorias.ativas,12);assert.equal(dados.categorias.excedentes,2);assert.equal(dados.formas_adicionais.excedentes,2);assert.equal(dados.fontes.excedentes,2);
  assert.equal(dados.formas_adicionais.cadastros.length,3);assert.equal(dados.categorias.cadastros.length,13);
  assert.equal((await one(u,'select public.consultar_franquias() dados')).dados.acesso_operacional,false);
  assert.equal(await count(u,'select count(*) n from public.movimentacoes'),0);
  assert.equal(await count(u,'select count(*) n from public.saldos_mensais'),0);
  assert.equal(await count(u,'select count(*) n from public.preferencias_usuario'),0);
  assert.equal(await count(u,'select count(*) n from public.movimentacoes_academicas'),1);
  assert.equal(await count(u,'select count(*) n from public.planos'),4);
  assert.equal(await count(u,'select count(*) n from public.categorias'),13);
  assert.equal(await count(u,'select count(*) n from public.categorias where user_id=$1',[b]),0);
  assert.equal((await q(u,'update public.movimentacoes set valor=99 where id=$1',[historico])).rowCount,0);
  assert.equal((await q(u,'delete from public.categorias where user_id=$1',[a])).rowCount,0);
  assert.equal((await q(u,'delete from public.fontes_pagamento where user_id=$1',[a])).rowCount,0);
  await assert.rejects(addMov(u,a,'Categoria 01'),/Regularização|row-level security/);
  await failure(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','nova')",[a],/Regularização|row-level security/);
  await q(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'academico','Acad 2')",[a]);
  await failure(x,'select public.reservar_audio($1,$2,1000)',[a,randomUUID()],/Regularização/);
  await failure(x,'update public.movimentacoes set valor=77 where id=$1',[historico],/Regularização/);
  await finishAudio(x,a,reserva,'interpretado');assert.equal((await one(admin,'select audios_consumidos from public.ciclos_assinatura where id=$1',[cicloReserva])).audios_consumidos,1);
  await q(u,'reset role');await authenticate(u,a);assert.equal((await consultar(u)).precisa_adequacao,true);
  console.log('OK: downgrade detectado, bloqueio persistente após novo acesso, RLS, IA, exceções de segurança/assinatura/academia e finalização de reserva anterior');

  const cat=ids(dados.categorias).slice(0,10),form=ids(dados.formas_adicionais).slice(0,1),fonte=ids(dados.fontes).slice(0,5);
  await assert.rejects(regular(u,ass,cat,null,fonte),/exatamente 1 formas/);
  await assert.rejects(regular(u,ass,cat.slice(0,9),form,fonte),/exatamente 10 categorias/);
  await assert.rejects(regular(u,ass,[...cat.slice(0,9),cat[0]],form,fonte),/Seleção de categorias inválida/);
  await assert.rejects(regular(u,ass,[...cat.slice(0,9),outro],form,fonte),/Seleção de categorias inválida/);
  await assert.rejects(regular(u,ass,[...cat.slice(0,9),previamenteBloqueado],form,fonte),/Seleção de categorias inválida/);
  await assert.rejects(regular(u,ass,cat,[academia],fonte),/Seleção de formas adicionais inválida/);
  await assert.rejects(regular(u,randomUUID(),cat,form,fonte),/Assinatura alterada/);
  assert.equal((await consultar(u)).categorias.ativas,12);assert.equal((await consultar(u)).fontes.ativas,7);
  assert.equal(await count(admin,"select count(*) n from public.historico_assinaturas where user_id=$1 and origem='usuario'",[a]),0);
  const retorno=(await regular(u,ass,cat,form,fonte)).dados;
  assert.equal(retorno.regularizado,true);assert.equal(retorno.bloqueados.categorias.length,2);assert.equal(retorno.bloqueados.formas_adicionais.length,2);assert.equal(retorno.bloqueados.fontes.length,2);
  dados=await consultar(u);assert.equal(dados.precisa_adequacao,false);assert.equal(dados.categorias.ativas,10);assert.equal(dados.formas_adicionais.ativas,1);assert.equal(dados.fontes.ativas,5);
  assert.equal(await count(u,'select count(*) n from public.movimentacoes'),2);
  assert.equal(await count(u,'select count(*) n from public.saldos_mensais'),1);
  assert.equal(await count(u,'select count(*) n from public.preferencias_usuario'),1);
  assert.deepEqual(await historically(historico),{categoria:'Categoria 12',forma_pagamento:'Forma 3',fonte_pagamento:'Fonte 7',valor:'10'});
  assert.equal((await historically(credito)).forma_pagamento,'Crédito');
  assert.equal(await count(admin,"select count(*) n from public.historico_assinaturas where user_id=$1 and origem='usuario' and detalhes->>'acao'='bloqueio'",[a]),1);
  await assert.rejects(regular(u,ass,cat,form,fonte),/Não existe regularização pendente/);
  await failure(u,'update public.categorias set ativo=false where id=$1',[cat[0]],/permission denied/);
  await failure(u,'update public.formas_pagamento set ativo=false where id=$1',[form[0]],/permission denied/);
  await failure(u,'update public.fontes_pagamento set ativo=false where id=$1',[fonte[0]],/permission denied/);
  await assert.rejects(addMov(u,a,'Categoria 12'),/Categoria bloqueada/);
  await assert.rejects(addMov(u,a,'Categoria 01','Forma 3'),/Forma de pagamento não cadastrada ou bloqueada/);
  await assert.rejects(addMov(u,a,'Categoria 01','Pix','Fonte 7'),/Fonte de pagamento não cadastrada ou bloqueada/);
  await q(u,'update public.movimentacoes set valor=12 where id=$1',[historico]);
  assert.equal((await historically(historico)).valor,'12');
  console.log('OK: escolha atômica dos três grupos, rejeição de IDs inválidos/estranhos/duplicados, auditoria e histórico preservado');

  const bloqueada=retorno.bloqueados.categorias.find(id=>dados.categorias.cadastros.some(c=>c.id===id&&c.nome==='Categoria 12'));
  const formaBloqueada=retorno.bloqueados.formas_adicionais.find(id=>dados.formas_adicionais.cadastros.some(c=>c.id===id&&c.nome==='Forma 3'));
  const fonteBloqueada=retorno.bloqueados.fontes.find(id=>dados.fontes.cadastros.some(c=>c.id===id&&c.nome==='Fonte 7'));
  await assert.rejects(reativar(u,ass,'categorias',bloqueada),/Sem vaga/);
  await assert.rejects(reativar(u,ass,'formas_adicionais',formaBloqueada),/Sem vaga/);
  await assert.rejects(reativar(u,ass,'fontes',fonteBloqueada),/Sem vaga/);
  await assert.rejects(reativar(u,ass,'categorias',outro),/Cadastro não encontrado/);
  await assert.rejects(reativar(u,ass,'formas_adicionais',academia),/Cadastro não encontrado/);
  await q(u,'delete from public.categorias where id=$1',[cat[0]]);
  assert.equal((await reativar(u,ass,'categorias',bloqueada)).dados.reativado,true);
  assert.equal((await reativar(u,ass,'categorias',bloqueada)).dados.reativado,false);
  assert.equal((await historically(historico)).categoria,'Categoria 12');
  await q(u,'delete from public.formas_pagamento where id=$1',[form[0]]);
  await reativar(u,ass,'formas_adicionais',formaBloqueada);
  await q(u,'delete from public.fontes_pagamento where id=$1',[fonte[0]]);
  await reativar(u,ass,'fontes',fonteBloqueada);
  await addMov(u,a,'Categoria 12','Forma 3','Fonte 7');
  await q(u,'delete from public.categorias where id=$1',[cat[1]]);
  await q(u,"insert into public.categorias(user_id,nome) values($1,'Categoria nova')",[a]);
  assert.equal((await consultar(u)).categorias.ativas,10);
  await assign(a,'premium');const maior=await assinatura(a);
  assert.equal((await consultar(u)).precisa_adequacao,false);
  assert.equal(await ativo('categorias',previamenteBloqueado),false);
  await assert.rejects(reativar(u,ass,'categorias',previamenteBloqueado),/Assinatura alterada/);
  await reativar(u,maior,'categorias',previamenteBloqueado);
  assert.equal(await ativo('categorias',previamenteBloqueado),true);
  assert.equal(await count(admin,"select count(*) n from public.historico_assinaturas where user_id=$1 and detalhes->>'acao'='reativacao'",[a]),4);
  console.log('OK: sem alternância livre, reativação somente com vaga, alternativa criar novo cadastro e upgrade sem reativação arbitrária');

  // Grupo sem excesso não é alterado; limite Personalizável zero exige seleção vazia explícita.
  const cb=await cadastro(b,'categorias','B2');for(let i=0;i<2;i++)await cadastro(b,'formas','B forma '+i);
  await custom(admin,b,{limite_categorias:null,limite_formas_adicionais:1,limite_fontes:0});const ab=await assinatura(b);
  await authenticate(u,b);let db=await consultar(u);assert.equal(db.categorias.limite,null);assert.equal(db.categorias.excedentes,0);
  await assert.rejects(regular(u,ab,[cb.id],ids(db.formas_adicionais).slice(0,1),null),/Categorias não possuem excesso/);
  await regular(u,ab,null,ids(db.formas_adicionais).slice(0,1),null);assert.equal((await consultar(u)).categorias.ativas,2);
  await cadastro(d,'categorias','D cat');await cadastro(d,'formas','D forma');await cadastro(d,'fontes','D fonte');
  await custom(admin,d,{limite_categorias:0,limite_formas_adicionais:0,limite_fontes:0});const ad=await assinatura(d);await authenticate(u,d);
  await assert.rejects(regular(u,ad,null,[],[]),/Selecione exatamente 0 categorias/);
  await regular(u,ad,[],[],[]);const dd=await consultar(u);assert.equal(dd.precisa_adequacao,false);assert.equal(dd.categorias.ativas,0);assert.equal(dd.formas_adicionais.ativas,0);assert.equal(dd.fontes.ativas,0);
  // Regressão integrada: franquias da etapa 2 continuam válidas depois da adequação.
  await addMov(u,d,'','Pix',null);await assert.rejects(addMov(u,d,'','Pix',null),/Limite de movimentações/);
  await q(x,'reset role; set role service_role');const da=randomUUID();await queryAudio(x,d,da);
  await failure(x,'select public.reservar_audio($1,$2,1000)',[d,randomUUID()],/Limite de áudios/);await finishAudio(x,d,da,'falha_tecnica');
  await authenticate(u,d,'aal1');assert.equal(await consultar(u),null);await assert.rejects(regular(u,ad,[],[],[]),/Sessão não autorizada/);
  await assert.rejects(reativar(u,ad,'categorias',dd.categorias.cadastros[0].id),/Sessão não autorizada/);
  await q(u,'reset role; set role anon');await failure(u,'select public.consultar_adequacao()',[],/permission denied/);
  console.log('OK: grupos ilimitados/sem excesso, limite zero, MFA e acesso anônimo');

  // Concorrência real: seleção só pode ocorrer uma vez, e duas reativações não ocupam uma vaga.
  const c1=await cadastro(c,'categorias','C1'),c2=await cadastro(c,'categorias','C2'),c3=await cadastro(c,'categorias','C3');await custom(admin,c);const ac=await assinatura(c);
  await authenticate(x,c);await authenticate(y,c);
  async function conc(first,second,pattern){
    await q(x,'begin');await first();await q(y,'begin');const pending=second().then(value=>({value}),error=>({error}));
    let waiting=false;for(let i=0;i<120;i++){const w=await one(admin,'select wait_event_type from pg_stat_activity where pid=$1',[y.processID]);if(w?.wait_event_type==='Lock'){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}
    await q(x,'commit');const result=await pending;await q(y,'rollback');assert.ok(waiting);assert.ok(result.error);assert.match(result.error.message,pattern);
  }
  await conc(()=>regular(x,ac,[c1.id],null,null),()=>regular(y,ac,[c2.id],null,null),/Não existe regularização pendente/);
  assert.equal(await ativo('categorias',c1.id),true);assert.equal(await ativo('categorias',c2.id),false);
  await q(x,'delete from public.categorias where id=$1',[c1.id]);
  await conc(()=>reativar(x,ac,'categorias',c2.id),()=>reativar(y,ac,'categorias',c3.id),/Sem vaga/);
  assert.equal(await count(admin,'select count(*) n from public.categorias where user_id=$1 and ativo',[c]),1);
  console.log('OK: concorrência real de regularização e de reativação da última vaga');
  console.log('TODOS OS TESTES DA ETAPA 3 PASSARAM');
} finally {
  await Promise.allSettled(clients.map(c=>c.end()));await server.stop().catch(()=>{});await rm(dir,{recursive:true,force:true});
}
