// PostgreSQL local em WASM. Simula somente o esquema Auth e as funções de segurança existentes.
// Não usa as credenciais ou o banco de produção do Supabase.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const db = new PGlite();
const migration = await readFile(new URL('../migrations/20261216232716_fundacao_planos_assinaturas.sql', import.meta.url), 'utf8');
const a = '10000000-0000-4000-8000-000000000001';
const b = '10000000-0000-4000-8000-000000000002';
const c = '10000000-0000-4000-8000-000000000003';
const session = '20000000-0000-4000-8000-000000000001';
const factor = '30000000-0000-4000-8000-000000000001';
const run = (sql, params) => db.query(sql, params);
const rows = async (sql, params) => (await run(sql, params)).rows;
const one = async (sql, params) => (await rows(sql, params))[0];
const count = async (sql, params) => Number((await one(sql, params)).n);
const fail = async (sql, params, pattern) => assert.rejects(() => run(sql, params), pattern);
const login = async (user, aal, sessionId = session) => {
  await db.exec('reset role');
  await run("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({sub:user, aal, session_id:sessionId})]);
  await db.exec('set role authenticated');
};

try {
  // Ambiente mínimo independente, com as mesmas condições das funções de segurança vigentes.
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create role supabase_auth_admin;
    create schema auth; create schema security_internal;
    grant usage on schema auth, security_internal to authenticated;
    create table auth.users (id uuid primary key, raw_app_meta_data jsonb not null default '{"must_change_password":false}');
    grant usage on schema auth to supabase_auth_admin;
    grant insert on auth.users to supabase_auth_admin;
    create table auth.mfa_factors (id uuid primary key, user_id uuid, status text, factor_type text);
    create table auth.sessions (id uuid primary key, user_id uuid, factor_id uuid, aal text, not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
    create function security_internal.sessao_mfa_valida() returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce((select auth.jwt()->>'aal') = 'aal2' and exists (
        select 1 from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id
        where s.id::text=(select auth.jwt()->>'session_id') and s.user_id=(select auth.uid())
          and s.aal='aal2' and (s.not_after is null or s.not_after>now()) and f.status='verified' and f.factor_type='totp'),false) $$;
    create function security_internal.senha_inicial_pendente() returns boolean language sql stable security definer set search_path = '' as $$
      select coalesce((select (u.raw_app_meta_data->>'must_change_password')='true' from auth.users u where u.id=(select auth.uid())),true) $$;
    create table public.movimentacoes (id integer primary key, descricao text);
    insert into public.movimentacoes values (1,'Registro preexistente');
  `);
  await run('insert into auth.users(id) values ($1), ($2)', [a,b]);
  await run("insert into auth.mfa_factors values ($1,$2,'verified','totp')",[factor,a]);
  await run("insert into auth.sessions values ($1,$2,$3,'aal2',null)",[session,a,factor]);
  await db.exec(migration);

  // Catálogo, migração de contas antigas e ausência de alterações na tabela operacional.
  assert.deepEqual(await rows('select codigo, limite_audios, limite_movimentacoes, limite_formas_adicionais, limite_fontes, limite_categorias from public.planos order by codigo'),[
    {codigo:'gratuito',limite_audios:15,limite_movimentacoes:100,limite_formas_adicionais:1,limite_fontes:5,limite_categorias:10},
    {codigo:'personalizavel',limite_audios:null,limite_movimentacoes:null,limite_formas_adicionais:null,limite_fontes:null,limite_categorias:null},
    {codigo:'plus',limite_audios:50,limite_movimentacoes:null,limite_formas_adicionais:5,limite_fontes:10,limite_categorias:25},
    {codigo:'premium',limite_audios:200,limite_movimentacoes:null,limite_formas_adicionais:null,limite_fontes:null,limite_categorias:null}
  ]);
  assert.equal(await count('select count(*) n from public.assinaturas'),2);
  assert.equal(await count('select count(*) n from public.ciclos_assinatura where audios_consumidos=0 and movimentacoes_consumidas=0 and limite_audios=15 and limite_movimentacoes=100 and inicio_ciclo=date_trunc(\'month\',now() at time zone \'America/Sao_Paulo\') at time zone \'America/Sao_Paulo\''),2);
  assert.equal(await count("select count(*) n from public.historico_assinaturas where tipo_evento='provisionamento'"),2);
  assert.deepEqual(await rows('select * from public.movimentacoes'),[{id:1,descricao:'Registro preexistente'}]);
  console.log('OK: catálogo, provisionamento das contas existentes, ciclo calendário e dados operacionais intactos');

  await db.exec('set role supabase_auth_admin');
  await run('insert into auth.users(id) values ($1)',[c]);
  await db.exec('reset role');
  assert.equal(await count('select count(*) n from public.assinaturas where user_id=$1',[c]),1);
  await run("select security_internal.atribuir_plano_administrativo($1,'gratuito','teste idempotência',null,true)",[c]);
  assert.equal(await count('select count(*) n from public.assinaturas where user_id=$1',[c]),1);
  assert.equal(await count('select count(*) n from public.ciclos_assinatura where user_id=$1',[c]),1);
  console.log('OK: novos cadastros recebem plano Gratuito e provisionamento é idempotente');

  const grantPlus = await one("select security_internal.atribuir_plano_administrativo($1,'plus','teste de Plus') id",[a]);
  const repeat = await one("select security_internal.atribuir_plano_administrativo($1,'plus','teste de repetição') id",[a]);
  assert.equal(repeat.id,grantPlus.id);
  assert.equal(await count('select count(*) n from public.assinaturas where user_id=$1 and encerrada_em is null and limite_audios=50 and acesso_relatorios',[a]),1);
  assert.equal(await count('select count(*) n from public.ciclos_assinatura where assinatura_id=$1 and encerrado_em is null and limite_audios=50 and audios_consumidos=0 and fim_ciclo=((inicio_ciclo at time zone \'America/Sao_Paulo\')+interval \'1 month\') at time zone \'America/Sao_Paulo\'',[grantPlus.id]),1);
  assert.equal(await count('select count(*) n from public.assinaturas where user_id=$1 and status=\'encerrada\'',[a]),1);
  await fail("select security_internal.atribuir_plano_administrativo($1,'personalizavel','teste incompleto')",[b], /Informe todas/);
  const custom = {valor_centavos:5900,limite_audios:350,limite_movimentacoes:500,limite_formas_adicionais:4,limite_fontes:8,limite_categorias:20,acesso_relatorios:false,tipo_suporte:'whatsapp'};
  await run("select security_internal.atribuir_plano_administrativo($1,'personalizavel','teste contrato',$2::jsonb)",[b,JSON.stringify(custom)]);
  assert.equal(await count('select count(*) n from public.assinaturas where user_id=$1 and encerrada_em is null and limite_audios=350 and valor_contratado_centavos=5900 and not acesso_relatorios',[b]),1);
  assert.equal(await count("select count(*) n from public.planos where codigo='personalizavel' and limite_audios is null"),1);
  console.log('OK: atribuição administrativa, snapshots personalizados, ciclo pago e preservação do histórico');

  const ciclo = (await one('select id from public.ciclos_assinatura where user_id=$1 and encerrado_em is null',[a])).id;
  await fail(`insert into public.assinaturas (user_id,plano_id,status,origem,tipo_ciclo,limite_audios,duracao_max_audio_segundos,acesso_relatorios,tipo_suporte) select user_id,plano_id,'ativa','administrativa','assinatura',limite_audios,30,true,'email' from public.assinaturas where id=$1`,[grantPlus.id],/unique constraint/);
  await fail('update public.ciclos_assinatura set audios_consumidos=51 where id=$1',[ciclo],/check constraint/);
  await fail('update public.ciclos_assinatura set audios_consumidos=50,audios_reservados=1 where id=$1',[ciclo],/check constraint/);
  const op = '40000000-0000-4000-8000-000000000001';
  await run("insert into public.historico_consumo(ciclo_id,user_id,recurso,origem,tipo_evento,quantidade,identificador_operacao) values ($1,$2,'audio','audio','consumo',1,$3)",[ciclo,a,op]);
  await fail("insert into public.historico_consumo(ciclo_id,user_id,recurso,origem,tipo_evento,quantidade,identificador_operacao) values ($1,$2,'audio','audio','consumo',1,$3)",[ciclo,a,op],/unique constraint/);
  await fail("insert into public.historico_consumo(ciclo_id,user_id,recurso,origem,tipo_evento,quantidade,identificador_operacao) values ($1,$2,'audio','audio','consumo',1,gen_random_uuid())",[ciclo,b],/foreign key constraint/);
  console.log('OK: constraints de franquia, idempotência e vínculos entre proprietários');

  // Testes em papéis de banco reais, com claims e sessão MFA simulados.
  const tabelas = ['planos','assinaturas','ciclos_assinatura','historico_consumo','historico_assinaturas'];
  await login(a,'aal2');
  assert.equal(await count('select count(*) n from public.planos'),4);
  for (const t of tabelas.slice(1)) {
    assert.equal(await count(`select count(*) n from public.${t} where user_id<>$1`,[a]),0);
    assert.ok(await count(`select count(*) n from public.${t} where user_id=$1`,[a])>0);
  }
  for (const t of tabelas) {
    await fail(`insert into public.${t} default values`,[],/permission denied/);
    await fail(`update public.${t} set id=id`,[],/permission denied/);
    await fail(`delete from public.${t}`,[],/permission denied/);
  }
  await fail("select security_internal.atribuir_plano_administrativo($1,'premium','tentativa de abuso')",[a],/permission denied/);
  await fail('select security_internal.provisionar_plano_gratuito()',[],/permission denied/);
  console.log('OK: RLS restringe os dados ao proprietário; cliente não altera tabelas nem atribui planos');

  await login(a,'aal1');
  for (const t of tabelas) assert.equal(await count(`select count(*) n from public.${t}`),0);
  await login(b,'aal2'); // Sessão de A não pertence a B.
  for (const t of tabelas) assert.equal(await count(`select count(*) n from public.${t}`),0);
  await db.exec('reset role');
  await run("update auth.users set raw_app_meta_data='{\"must_change_password\":true}' where id=$1",[a]);
  await login(a,'aal2');
  for (const t of tabelas) assert.equal(await count(`select count(*) n from public.${t}`),0);
  await db.exec('reset role');
  await run("update auth.users set raw_app_meta_data='{\"must_change_password\":false}' where id=$1",[a]);
  await run('delete from auth.mfa_factors where id=$1',[factor]);
  await login(a,'aal2');
  for (const t of tabelas) assert.equal(await count(`select count(*) n from public.${t}`),0);
  await db.exec('reset role; set role anon');
  for (const t of tabelas) await fail(`select * from public.${t}`,[],/permission denied/);
  await db.exec('reset role');
  console.log('OK: AAL1, sessão de terceiro, senha inicial pendente, MFA removido e anon bloqueados');
  console.log('TODOS OS TESTES LOCAIS PASSARAM');
} finally {
  await db.close();
}
