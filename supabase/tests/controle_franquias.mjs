// Testes reais de PostgreSQL 17 com sessões concorrentes, sem conexão com o Supabase hospedado.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, appendFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const dir = await mkdtemp(join(tmpdir(),'financeiro-franquias-'));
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
    create function public.sincronizar_fonte_movimentacoes() returns trigger language plpgsql set search_path='' as $$ begin
      if tg_op='UPDATE' and new.nome is distinct from old.nome then update public.movimentacoes set fonte_pagamento=new.nome where user_id=old.user_id and lower(btrim(fonte_pagamento))=lower(btrim(old.nome));
      elsif tg_op='DELETE' then update public.movimentacoes set fonte_pagamento=null where user_id=old.user_id and lower(btrim(fonte_pagamento))=lower(btrim(old.nome)); end if; return coalesce(new,old); end $$;
    create trigger sincronizar_fonte_movimentacoes after delete or update of nome on public.fontes_pagamento for each row execute function public.sincronizar_fonte_movimentacoes();
    do $$ declare t text; begin foreach t in array array['movimentacoes','formas_pagamento','fontes_pagamento','movimentacoes_academicas'] loop
      execute format('alter table public.%I enable row level security',t);
      execute format('grant select,insert,update,delete on public.%I to authenticated',t);
      execute format('grant all on public.%I to service_role',t);
      execute format('create policy dono on public.%I for all to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id)',t);
      execute format('create policy mfa on public.%I as restrictive for all to authenticated using((select security_internal.sessao_mfa_valida()) and not (select security_internal.senha_inicial_pendente())) with check((select security_internal.sessao_mfa_valida()) and not (select security_internal.senha_inicial_pendente()))',t);
    end loop; end $$;
    grant usage,select on all sequences in schema public to authenticated,service_role;
  `);
  for(const id of accounts){const factor=randomUUID();await q(admin,'insert into auth.users(id) values($1)',[id]);await q(admin,"insert into auth.mfa_factors values($1,$2,'verified','totp')",[factor,id]);await q(admin,"insert into auth.sessions values($1,$2,$3,'aal2',null)",[sessions.get(id),id,factor]);}
  await q(admin,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data) values($1,'saida',90,'Mercado','Crédito','2020-01-01'),($1,'saida',20,'mercádo','Pix','2020-01-01')",[a]);
  await q(admin,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','Vale 1'),($1,'principal','Vale 2')",[b]);
  const migration1=await readFile(new URL('../migrations/20261216232716_fundacao_planos_assinaturas.sql',import.meta.url),'utf8');
  const migration2=await readFile(new URL('../migrations/20261216233640_controle_franquias.sql',import.meta.url),'utf8');
  await q(admin,migration1);await q(admin,migration2);
  assert.equal(await count(admin,'select count(*) n from public.categorias where user_id=$1',[a]),1);
  assert.equal(await count(admin,"select count(*) n from public.movimentacoes where user_id=$1 and origem_registro='historico'",[a]),2);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,0);
  assert.equal(await count(admin,'select count(*) n from public.formas_pagamento where user_id=$1 and ativo',[b]),2);
  console.log('OK: migração preserva valores/textos, consolida categorias e não apaga excedentes antigos');

  await authenticate(u,a);
  const op=randomUUID(); const mov=(await addMov(u,a,'Mercado','Débito',null,op)).rows[0].id;
  await q(u,'update public.movimentacoes set valor=11 where id=$1',[mov]);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,1);
  await q(u,'delete from public.movimentacoes where id=$1',[mov]);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,1);
  await failure(u,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data,identificador_operacao) values($1,'saida',10,'Mercado','Pix','2020-01-01',$2)",[a,op],/operação já foi registrada/);
  const dup=randomUUID();await addMov(u,a,'Mercado','Pix',null,dup);
  await q(u,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data,identificador_operacao) values($1,'saida',10,'Mercado','Pix','2020-01-01',$2) on conflict do nothing",[a,dup]);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,2);
  await failure(u,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data) values($1,'saida',-10,'Mercado','Pix',current_date)",[a],/check constraint/);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,2);
  await q(u,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data) select $1,'saida',1,'Mercado','Dinheiro','2020-01-01' from generate_series(1,97)",[a]);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,99);
  await failure(u,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data) select $1,'saida',1,'Mercado','Pix',current_date from generate_series(1,2)",[a],/Limite de movimentações/);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,99);
  await addMov(u,a,'Mercado');
  await failure(u,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data) values($1,'saida',10,'Mercado','Pix',current_date)",[a],/Limite de movimentações/);
  assert.equal((await current(admin,a)).movimentacoes_consumidas,100);
  console.log('OK: 100 movimentações, data retroativa, falha/lote atômico, edição/exclusão e retry idempotente');

  // Usa uma conta distinta para a fiscalização dos cadastros, com os limites comerciais do Gratuito.
  await authenticate(u,b);
  await failure(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','Vale 3')",[b],/Limite de formas_pagamento/);
  await q(u,"delete from public.formas_pagamento where user_id=$1 and nome in ('Vale 1','Vale 2')",[b]);
  await q(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','Vale')",[b]);
  await failure(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','PIX')",[b],/padrão já existe/);
  await failure(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal',' Outro ') ",[b],/Limite de formas_pagamento/);
  await q(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'academico','A'),($1,'academico','B')",[b]);
  for(let i=1;i<=5;i++)await q(u,'insert into public.fontes_pagamento(user_id,nome) values($1,$2)',[b,'Fonte '+i]);
  await failure(u,'insert into public.fontes_pagamento(user_id,nome) values($1,$2)',[b,'Fonte 6'],/Limite de fontes_pagamento/);
  await addMov(u,b,'Compras','Vale','Fonte 1');
  for(let i=1;i<=9;i++)await q(u,'insert into public.categorias(user_id,nome) values($1,$2)',[b,'Cat '+i]);
  await failure(u,'insert into public.categorias(user_id,nome) values($1,$2)',[b,'cat 10'],/Limite de categorias/);
  await failure(u,'insert into public.categorias(user_id,nome) values($1,$2)',[b,'COMPRÁS'],/unique constraint/);
  const before=await current(admin,b);
  await assert.rejects(addMov(u,b,'Nova categoria'),/Limite de categorias/);
  assert.equal((await current(admin,b)).movimentacoes_consumidas,before.movimentacoes_consumidas);
  await assert.rejects(addMov(u,b,'Compras','Inexistente'),/Forma de pagamento/);
  await assert.rejects(addMov(u,b,'Compras','Pix','Inexistente'),/Fonte de pagamento/);
  await q(u,"update public.categorias set nome='Compras novas' where user_id=$1 and nome='Compras'",[b]);
  await q(u,"update public.formas_pagamento set nome='Vale novo' where user_id=$1 and nome='Vale'",[b]);
  await q(u,"update public.fontes_pagamento set nome='Fonte nova' where user_id=$1 and nome='Fonte 1'",[b]);
  assert.deepEqual(await one(admin,'select categoria,forma_pagamento,fonte_pagamento from public.movimentacoes where user_id=$1',[b]),{categoria:'Compras novas',forma_pagamento:'Vale novo',fonte_pagamento:'Fonte nova'});
  await q(u,"delete from public.categorias where user_id=$1 and nome='Compras novas'",[b]);
  await q(u,"delete from public.formas_pagamento where user_id=$1 and nome='Vale novo'",[b]);
  await q(u,"delete from public.fontes_pagamento where user_id=$1 and nome='Fonte nova'",[b]);
  const clean=await one(admin,'select categoria,forma_pagamento,fonte_pagamento,valor from public.movimentacoes where user_id=$1',[b]);
  assert.deepEqual(clean,{categoria:'',forma_pagamento:null,fonte_pagamento:null,valor:'10'});
  await q(u,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','Boleto')",[b]);
  await q(u,"insert into public.fontes_pagamento(user_id,nome) values($1,'Fonte 6')",[b]);
  await addMov(u,b,'Nova categoria','Crédito','Fonte 6');
  await failure(u,"insert into public.categorias(user_id,nome) values($1,'Não informada')",[b],/Nome reservado/);
  await q(admin,"update public.categorias set ativo=false where user_id=$1 and nome='Cat 1'",[b]);
  await assert.rejects(addMov(u,b,'Cat 1'),/Categoria bloqueada/);
  await q(admin,"update public.categorias set ativo=true where user_id=$1 and nome='Cat 1'",[b]);
  await failure(u,"update public.categorias set ativo=false where user_id=$1",[b],/permission denied/);
  await failure(u,"update public.formas_pagamento set ativo=false where user_id=$1",[b],/permission denied/);
  await failure(u,"update public.fontes_pagamento set ativo=false where user_id=$1",[b],/permission denied/);
  await failure(u,"insert into public.movimentacoes(user_id,tipo_movimentacao,valor,categoria,forma_pagamento,data,origem_registro) values($1,'saida',1,'Nova categoria','Pix',current_date,'audio')",[b],/permission denied/);
  await failure(u,"update public.ciclos_assinatura set movimentacoes_consumidas=0 where user_id=$1",[b],/permission denied/);
  await failure(u,'select public.reservar_audio($1,$2,1000)',[b,randomUUID()],/permission denied/);
  await failure(u,'select public.finalizar_audio($1,$2,\'falha_tecnica\')',[b,randomUUID()],/permission denied/);
  await failure(u,'select security_internal.bloquear_franquias($1)',[b],/permission denied/);
  const info=(await one(u,'select public.consultar_franquias() dados')).dados;
  assert.equal(info.categorias.ativas,10);assert.equal(info.formas_adicionais.ativas,1);assert.equal(info.fontes.ativas,5);
  await authenticate(u,b,'aal1');assert.equal((await one(u,'select public.consultar_franquias() dados')).dados,null);
  await authenticate(u,b);await failure(u,'insert into public.categorias(user_id,nome) values($1,$2)',[a,'Outra conta'],/row-level security/);
  assert.equal(await count(u,'select count(*) n from public.categorias where user_id=$1',[a]),0);
  console.log('OK: 10 categorias/1 forma adicional/5 fontes, 4 padrões livres, acadêmico separado, remoção de vínculos e segurança');

  // Somente a operação que reservou o saldo pode concluir; as falhas liberam e o replay não desconta de novo.
  await q(x,'reset role; set role service_role');
  const idAudio=randomUUID();
  await failure(x,'select public.reservar_audio($1,$2,30001)',[a,idAudio],/Duração máxima/);
  assert.equal((await queryAudio(x,a,idAudio,30000)).resultado.nova_reserva,true);
  assert.equal((await queryAudio(x,a,idAudio,30000)).resultado.nova_reserva,false);
  assert.equal((await finishAudio(x,a,idAudio,'interpretado')).resultado.nova_finalizacao,true);
  assert.equal((await finishAudio(x,a,idAudio,'interpretado')).resultado.nova_finalizacao,false);
  await failure(x,"select public.finalizar_audio($1,$2,'falha_tecnica')",[a,idAudio],/outro resultado/);
  await failure(x,"select public.finalizar_audio($1,$2,'interpretado')",[b,idAudio],/não encontrada/);
  const failed=randomUUID();await queryAudio(x,a,failed);await finishAudio(x,a,failed,'falha_tecnica');
  assert.equal((await current(admin,a)).audios_consumidos,1);assert.equal((await current(admin,a)).audios_reservados,0);
  for(const result of ['parcial','nao_financeiro']){const id=randomUUID();await queryAudio(x,a,id);await finishAudio(x,a,id,result);}
  const reserves=[];
  for(let i=0;i<12;i++){const id=randomUUID();reserves.push(id);await queryAudio(x,a,id);}
  await failure(x,'select public.reservar_audio($1,$2,1000)',[a,randomUUID()],/Limite de áudios/);
  assert.equal((await current(admin,a)).audios_consumidos,3);assert.equal((await current(admin,a)).audios_reservados,12);
  await finishAudio(x,a,reserves[0],'falha_tecnica');const capped=randomUUID();await queryAudio(x,a,capped);
  await finishAudio(x,a,capped,'interpretado');
  assert.equal((await current(admin,a)).audios_consumidos,4);assert.equal((await current(admin,a)).audios_reservados,11);
  console.log('OK: reserva, duração 30s, resultados parciais/não financeiros, liberação por falha e limite de 15 áudios');

  // O antigo ciclo expirado é encerrado; reservas antigas são concluídas somente no ciclo de origem.
  const anterior=(await current(admin,a)).id;
  await q(admin,"update public.ciclos_assinatura set inicio_ciclo=(date_trunc('month',now() at time zone 'America/Sao_Paulo')-interval '1 month') at time zone 'America/Sao_Paulo',fim_ciclo=date_trunc('month',now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo' where id=$1",[anterior]);
  await authenticate(u,a);const projected=(await one(u,'select public.consultar_franquias() dados')).dados;assert.equal(projected.audios.disponiveis,15);assert.equal(projected.movimentacoes.disponiveis,100);
  await addMov(u,a);const novo=await current(admin,a);assert.notEqual(novo.id,anterior);assert.equal(novo.movimentacoes_consumidas,1);assert.equal(novo.audios_consumidos,0);
  await finishAudio(x,a,reserves[1],'interpretado');assert.equal((await current(admin,a)).audios_consumidos,0);
  assert.equal(Number((await one(admin,'select audios_consumidos from public.ciclos_assinatura where id=$1',[anterior])).audios_consumidos),5);
  await q(admin,"select security_internal.atribuir_plano_administrativo($1,'plus','teste pago')",[a]);const pago=await current(admin,a);
  await q(admin,"update public.ciclos_assinatura set inicio_ciclo=now()-interval '1 month',fim_ciclo=now()-interval '1 hour' where id=$1",[pago.id]);
  await assert.rejects(addMov(u,a),/Ciclo expirado/);
  await q(admin,"update public.assinaturas set status='tolerancia',inicio_tolerancia=now()-interval '1 hour',fim_tolerancia=now()+interval '71 hours' where id=$1",[pago.assinatura_id]);
  await addMov(u,a);assert.equal((await current(admin,a)).id,pago.id);
  await q(admin,"update public.assinaturas set inicio_tolerancia=now()-interval '73 hours',fim_tolerancia=now()-interval '1 hour' where id=$1",[pago.assinatura_id]);
  await assert.rejects(addMov(u,a),/tolerância encerrado/);
  console.log('OK: novo mês gratuito, saldo não acumulado, reservas antigas, vencimento pago e tolerância sem franquia nova');

  // Disputa real entre conexões independentes pela última vaga, com transação A ainda aberta.
  await custom(admin,c);await custom(admin,d);
  const conc=async(first,second,pattern)=>{
    await q(x,'begin');await first(x);
    await q(y,'begin');const pending=second(y).then(value=>({value}),error=>({error}));
    // Confirma que Y realmente está aguardando o lock antes de liberar X.
    const pid=Number((await one(admin,'select pid from pg_stat_activity where pid=$1',[y.processID])).pid);
    let waiting=false;
    for(let i=0;i<100;i++){const row=await one(admin,'select wait_event_type from pg_stat_activity where pid=$1',[pid]);if(row?.wait_event_type==='Lock'){waiting=true;break;}await new Promise(r=>setTimeout(r,10));}
    await q(x,'commit');const result=await pending;await q(y,'rollback');
    assert.ok(waiting,'a segunda sessão precisa disputar um lock real');assert.ok(result.error);assert.match(result.error.message,pattern);
  };
  await authenticate(x,c);await authenticate(y,c);
  await conc(k=>q(k,"insert into public.categorias(user_id,nome) values($1,'C1')",[c]),k=>q(k,"insert into public.categorias(user_id,nome) values($1,'C2')",[c]),/Limite de categorias/);
  await conc(k=>q(k,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','A')",[c]),k=>q(k,"insert into public.formas_pagamento(user_id,ambiente,nome) values($1,'principal','B')",[c]),/Limite de formas_pagamento/);
  await conc(k=>q(k,"insert into public.fontes_pagamento(user_id,nome) values($1,'A')",[c]),k=>q(k,"insert into public.fontes_pagamento(user_id,nome) values($1,'B')",[c]),/Limite de fontes_pagamento/);
  await conc(k=>addMov(k,c,'C1'),k=>addMov(k,c,'C1'),/Limite de movimentações/);
  await q(x,'reset role; set role service_role');await q(y,'reset role; set role service_role');
  await conc(k=>queryAudio(k,c,randomUUID()),k=>queryAudio(k,c,randomUUID()),/Limite de áudios/);
  assert.equal((await current(admin,c)).movimentacoes_consumidas,1);assert.equal((await current(admin,c)).audios_reservados,1);
  // Snapshot REPEATABLE READ desatualizado não pode contornar a contagem.
  await authenticate(x,d);await authenticate(y,d);
  await q(y,'begin isolation level repeatable read');await q(y,'select count(*) from public.categorias');
  await q(x,"insert into public.categorias(user_id,nome) values($1,'D1')",[d]);
  await failure(y,"insert into public.categorias(user_id,nome) values($1,'D2')",[d],/could not serialize access/);await q(y,'rollback');
  assert.equal(await count(admin,'select count(*) n from public.categorias where user_id=$1',[d]),1);
  console.log('OK: concorrência real nas cinco franquias e proteção REPEATABLE READ');
  console.log('TODOS OS TESTES DA ETAPA 2 PASSARAM');
}finally{
  await Promise.allSettled(clients.map(c=>c.end()));await server.stop().catch(()=>{});await rm(dir,{recursive:true,force:true});
}
