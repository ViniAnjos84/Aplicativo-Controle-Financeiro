-- Etapa 3: conformidade obrigatória dos cadastros. A pendência é calculada no banco,
-- não é um sinalizador no navegador. O ciclo comercial e o frontend serão integrados depois.

-- Auditamos a escolha e a reativação sem alterar historicamente os contratos.
alter table public.historico_assinaturas add column detalhes jsonb
    check (detalhes is null or jsonb_typeof(detalhes)='object');
alter table public.historico_assinaturas drop constraint historico_assinaturas_origem_check;
alter table public.historico_assinaturas add constraint historico_assinaturas_origem_check
    check (origem in ('sistema','administrador','gateway','usuario'));

-- Resumo central compartilhado pela RLS, pelo backend e pela interface.
-- Não expor uma função que aceite um UUID arbitrário ao cliente.
create function security_internal.resumo_adequacao(p_user_id uuid)
returns table (assinatura_id uuid, limite_categorias integer, categorias_ativas bigint,
    limite_formas integer, formas_ativas bigint, limite_fontes integer, fontes_ativas bigint,
    precisa_adequacao boolean)
language sql stable security invoker set search_path = '' as $$
    select a.id,a.limite_categorias,c.total,a.limite_formas_adicionais,f.total,a.limite_fontes,s.total,
        (a.limite_categorias is not null and c.total>a.limite_categorias)
        or (a.limite_formas_adicionais is not null and f.total>a.limite_formas_adicionais)
        or (a.limite_fontes is not null and s.total>a.limite_fontes)
    from public.assinaturas a
    cross join lateral (select count(*) total from public.categorias where user_id=a.user_id and ativo) c
    cross join lateral (select count(*) total from public.formas_pagamento where user_id=a.user_id and ambiente='principal' and ativo and not security_internal.forma_padrao(nome)) f
    cross join lateral (select count(*) total from public.fontes_pagamento where user_id=a.user_id and ativo) s
    where a.user_id=p_user_id and a.encerrada_em is null;
$$;
revoke all on function security_internal.resumo_adequacao(uuid) from public, anon, authenticated, service_role;
grant execute on function security_internal.resumo_adequacao(uuid) to service_role;

-- SECURITY DEFINER privado para a RLS: evita recursão ao contar dados protegidos.
-- Somente a própria conta autenticada, com as mesmas três proteções de segurança.
create function security_internal.usuario_conforme() returns boolean
language plpgsql stable security definer set search_path='' as $$
declare v_user uuid := auth.uid(); v_conforme boolean;
begin
    if v_user is null or not coalesce(security_internal.sessao_mfa_valida(),false)
        or coalesce(security_internal.senha_inicial_pendente(),true) then return false; end if;
    select not precisa_adequacao into v_conforme from security_internal.resumo_adequacao(v_user);
    return coalesce(v_conforme,false);
end; $$;
revoke all on function security_internal.usuario_conforme() from public, anon, authenticated, service_role;
grant execute on function security_internal.usuario_conforme() to authenticated;

-- Usada somente após adquirir o lock de franquia, inclusive em escritas via backend.
create function security_internal.exigir_adequacao(p_user_id uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare v_pendente boolean;
begin
    perform security_internal.exigir_usuario_franquia(p_user_id);
    select precisa_adequacao into v_pendente from security_internal.resumo_adequacao(p_user_id);
    if not found then raise exception 'Assinatura vigente não encontrada' using errcode='P0001'; end if;
    if v_pendente then raise exception 'Regularização de cadastros obrigatória' using errcode='P0001'; end if;
end; $$;
revoke all on function security_internal.exigir_adequacao(uuid) from public, anon, authenticated, service_role;
grant execute on function security_internal.exigir_adequacao(uuid) to service_role;

-- Bloqueia acesso aos dados operacionais enquanto a escolha estiver pendente. Catálogos,
-- assinatura, segurança/Auth e histórico da assinatura seguem consultáveis para regularizar.
-- A versão acadêmica não participa do plano de assinatura.
do $$
declare t text; predicado text;
begin
    foreach t in array array['movimentacoes','saldos_mensais','preferencias_usuario'] loop
        execute format('create policy exigir_adequacao_plano on public.%I as restrictive for all to authenticated using ((select security_internal.usuario_conforme())) with check ((select security_internal.usuario_conforme()))',t);
    end loop;
    foreach t in array array['categorias','formas_pagamento','fontes_pagamento'] loop
        predicado := case when t='formas_pagamento' then '(ambiente = ''academico'' or (select security_internal.usuario_conforme()))' else '(select security_internal.usuario_conforme())' end;
        execute format('create policy exigir_adequacao_insert on public.%I as restrictive for insert to authenticated with check (%s)',t,predicado);
        execute format('create policy exigir_adequacao_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)',t,predicado,predicado);
        execute format('create policy exigir_adequacao_delete on public.%I as restrictive for delete to authenticated using (%s)',t,predicado);
    end loop;
end; $$;

-- Defesa transacional para escritas do app mesmo quando um backend confiável usa service_role.
-- A verificação ocorre ANTES da mutação, e sob o mesmo lock do upgrade/downgrade.
-- A única exceção é reduzir o conjunto ativo (a RPC privilegiada de regularização).
create function security_internal.bloquear_operacao_pendente() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_user uuid;
begin
    if tg_table_name='formas_pagamento' then
        if tg_op='UPDATE' and new.ambiente is distinct from old.ambiente then raise exception 'Ambiente imutável' using errcode='42501'; end if;
        if (case when tg_op='DELETE' then old.ambiente else new.ambiente end)='academico' then
            if tg_op='DELETE' then return old; else return new; end if;
        end if;
    end if;
    v_user:=case when tg_op='DELETE' then old.user_id else new.user_id end;
    -- Limpeza em cascata na exclusão real de uma conta Auth não depende de assinatura.
    if tg_op='DELETE' and not exists(select 1 from auth.users where id=v_user) then return old; end if;
    perform security_internal.bloquear_franquias(v_user);
    if tg_table_name in ('categorias','formas_pagamento','fontes_pagamento') and tg_op='UPDATE' then
        -- Cliente não tem grant UPDATE(ativo). A RPC só altera essa coluna, nunca nome/vínculos.
        -- Desconsidera a coluna gerada chave, ainda não calculada no BEFORE da categoria.
        if old.ativo and not new.ativo
            and (to_jsonb(new)-array['ativo','chave']) = (to_jsonb(old)-array['ativo','chave']) then return new; end if;
    end if;
    perform security_internal.exigir_adequacao(v_user);
    if tg_op='DELETE' then return old; else return new; end if;
end; $$;
revoke all on function security_internal.bloquear_operacao_pendente() from public, anon, authenticated, service_role;

do $$
declare t text;
begin
    foreach t in array array['movimentacoes','saldos_mensais','preferencias_usuario','categorias','formas_pagamento','fontes_pagamento'] loop
        execute format('create trigger controle_adequacao_operacao before insert or update or delete on public.%I for each row execute function security_internal.bloquear_operacao_pendente()',t);
    end loop;
end; $$;

-- Consulta pública sem argumento de usuário, com RLS existente. IDs bigint são strings no
-- JSON para não perder precisão no frontend. Cadastro padrão não é opção de bloqueio.
create function public.consultar_adequacao() returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v_user uuid:=auth.uid(); a public.assinaturas%rowtype;
    v_categorias jsonb; v_formas jsonb; v_fontes jsonb; v_cat bigint; v_form bigint; v_font bigint;
begin
    select * into a from public.assinaturas where user_id=v_user and encerrada_em is null;
    if not found then return null; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',id::text,'nome',nome,'ativo',ativo) order by nome,id),'[]'::jsonb),count(*) filter(where ativo)
        into v_categorias,v_cat from public.categorias where user_id=v_user;
    select coalesce(jsonb_agg(jsonb_build_object('id',id::text,'nome',nome,'ativo',ativo) order by nome,id),'[]'::jsonb),count(*) filter(where ativo)
        into v_formas,v_form from public.formas_pagamento where user_id=v_user and ambiente='principal' and not security_internal.forma_padrao(nome);
    select coalesce(jsonb_agg(jsonb_build_object('id',id::text,'nome',nome,'ativo',ativo) order by nome,id),'[]'::jsonb),count(*) filter(where ativo)
        into v_fontes,v_font from public.fontes_pagamento where user_id=v_user;
    return jsonb_build_object('assinatura_id',a.id,'plano_id',a.plano_id,
        'precisa_adequacao',(a.limite_categorias is not null and v_cat>a.limite_categorias)
            or (a.limite_formas_adicionais is not null and v_form>a.limite_formas_adicionais)
            or (a.limite_fontes is not null and v_font>a.limite_fontes),
        'categorias',jsonb_build_object('limite',a.limite_categorias,'ativas',v_cat,'excedentes',greatest(v_cat-a.limite_categorias,0),'cadastros',v_categorias),
        'formas_adicionais',jsonb_build_object('limite',a.limite_formas_adicionais,'ativas',v_form,'excedentes',greatest(v_form-a.limite_formas_adicionais,0),'cadastros',v_formas),
        'fontes',jsonb_build_object('limite',a.limite_fontes,'ativas',v_font,'excedentes',greatest(v_font-a.limite_fontes,0),'cadastros',v_fontes));
end; $$;
revoke all on function public.consultar_adequacao() from public, anon, authenticated, service_role;
grant execute on function public.consultar_adequacao() to authenticated;

-- As RPCs públicas são SECURITY INVOKER. Somente funções privadas e com identidade derivada
-- da sessão podem alterar ativo, pois os papéis do frontend não possuem essa permissão.
create function security_internal.regularizar_cadastros(p_assinatura_id uuid,p_categorias uuid[],p_formas bigint[],p_fontes bigint[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); a public.assinaturas%rowtype; r record;
    v_cat jsonb:='[]'; v_form jsonb:='[]'; v_font jsonb:='[]'; v_contagem bigint;
begin
    if v_user is null or not coalesce(security_internal.sessao_mfa_valida(),false)
        or coalesce(security_internal.senha_inicial_pendente(),true) then raise exception 'Sessão não autorizada' using errcode='42501'; end if;
    a:=security_internal.bloquear_franquias(v_user);
    if a.id is null or a.id is distinct from p_assinatura_id then raise exception 'Assinatura alterada; atualize a seleção' using errcode='P0001'; end if;
    select * into strict r from security_internal.resumo_adequacao(v_user);
    if not r.precisa_adequacao then raise exception 'Não existe regularização pendente' using errcode='P0001'; end if;

    -- Exigir exatamente a quantidade permitida em cada grupo excedente. NULL = grupo não afetado;
    -- array vazio é a escolha explícita quando o limite negociado é zero. Rejeitar IDs alheios,
    -- duplicados, nulos, acadêmicos ou previamente bloqueados. Todas as escolhas são atômicas.
    if r.limite_categorias is not null and r.categorias_ativas>r.limite_categorias then
        if p_categorias is null or cardinality(p_categorias)<>r.limite_categorias then raise exception 'Selecione exatamente % categorias ativas',r.limite_categorias using errcode='22023'; end if;
        select count(*) into v_contagem from public.categorias where user_id=v_user and ativo and id=any(p_categorias);
        if v_contagem<>r.limite_categorias then raise exception 'Seleção de categorias inválida' using errcode='22023'; end if;
    elsif p_categorias is not null then raise exception 'Categorias não possuem excesso; não é permitido alternar cadastros' using errcode='22023'; end if;
    if r.limite_formas is not null and r.formas_ativas>r.limite_formas then
        if p_formas is null or cardinality(p_formas)<>r.limite_formas then raise exception 'Selecione exatamente % formas adicionais ativas',r.limite_formas using errcode='22023'; end if;
        select count(*) into v_contagem from public.formas_pagamento where user_id=v_user and ambiente='principal' and ativo and not security_internal.forma_padrao(nome) and id=any(p_formas);
        if v_contagem<>r.limite_formas then raise exception 'Seleção de formas adicionais inválida' using errcode='22023'; end if;
    elsif p_formas is not null then raise exception 'Formas não possuem excesso; não é permitido alternar cadastros' using errcode='22023'; end if;
    if r.limite_fontes is not null and r.fontes_ativas>r.limite_fontes then
        if p_fontes is null or cardinality(p_fontes)<>r.limite_fontes then raise exception 'Selecione exatamente % fontes ativas',r.limite_fontes using errcode='22023'; end if;
        select count(*) into v_contagem from public.fontes_pagamento where user_id=v_user and ativo and id=any(p_fontes);
        if v_contagem<>r.limite_fontes then raise exception 'Seleção de fontes inválida' using errcode='22023'; end if;
    elsif p_fontes is not null then raise exception 'Fontes não possuem excesso; não é permitido alternar cadastros' using errcode='22023'; end if;

    if p_categorias is not null then
        with bloqueados as (update public.categorias set ativo=false where user_id=v_user and ativo and not(id=any(p_categorias)) returning id)
        select coalesce(jsonb_agg(id::text order by id),'[]'::jsonb) into v_cat from bloqueados;
    end if;
    if p_formas is not null then
        with bloqueados as (update public.formas_pagamento set ativo=false where user_id=v_user and ambiente='principal' and ativo and not security_internal.forma_padrao(nome) and not(id=any(p_formas)) returning id)
        select coalesce(jsonb_agg(id::text order by id),'[]'::jsonb) into v_form from bloqueados;
    end if;
    if p_fontes is not null then
        with bloqueados as (update public.fontes_pagamento set ativo=false where user_id=v_user and ativo and not(id=any(p_fontes)) returning id)
        select coalesce(jsonb_agg(id::text order by id),'[]'::jsonb) into v_font from bloqueados;
    end if;
    perform security_internal.exigir_adequacao(v_user);
    insert into public.historico_assinaturas(user_id,assinatura_id,tipo_evento,origem,motivo,detalhes)
        values(v_user,a.id,'regularizacao','usuario','Seleção de cadastros ativos',jsonb_build_object('acao','bloqueio','categorias',v_cat,'formas_adicionais',v_form,'fontes',v_font));
    return jsonb_build_object('regularizado',true,'assinatura_id',a.id,'bloqueados',jsonb_build_object('categorias',v_cat,'formas_adicionais',v_form,'fontes',v_font));
end; $$;
revoke all on function security_internal.regularizar_cadastros(uuid,uuid[],bigint[],bigint[]) from public, anon, authenticated, service_role;
grant execute on function security_internal.regularizar_cadastros(uuid,uuid[],bigint[],bigint[]) to authenticated;

create function public.regularizar_cadastros(p_assinatura_id uuid,p_categorias uuid[] default null,p_formas bigint[] default null,p_fontes bigint[] default null)
returns jsonb language sql security invoker set search_path='' as $$
    select security_internal.regularizar_cadastros(p_assinatura_id,p_categorias,p_formas,p_fontes)
$$;
revoke all on function public.regularizar_cadastros(uuid,uuid[],bigint[],bigint[]) from public, anon, authenticated, service_role;
grant execute on function public.regularizar_cadastros(uuid,uuid[],bigint[],bigint[]) to authenticated;

-- Uma reativação ocupa uma vaga real, sem desativar outros cadastros. Sem alternância livre.
-- Se o usuário quiser abrir espaço, deve excluir voluntariamente um cadastro (regra da etapa 2).
-- Não há reativação automática em upgrade: o usuário escolhe quais registros recuperará.
create function security_internal.reativar_cadastro(p_assinatura_id uuid,p_recurso text,p_cadastro_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); a public.assinaturas%rowtype; v_ativo boolean; r record; v_id_uuid uuid; v_id_bigint bigint;
begin
    if v_user is null or not coalesce(security_internal.sessao_mfa_valida(),false)
        or coalesce(security_internal.senha_inicial_pendente(),true) then raise exception 'Sessão não autorizada' using errcode='42501'; end if;
    if p_recurso is null or p_recurso not in ('categorias','formas_adicionais','fontes') or p_cadastro_id is null then raise exception 'Cadastro inválido' using errcode='22023'; end if;
    a:=security_internal.bloquear_franquias(v_user);
    if a.id is null or a.id is distinct from p_assinatura_id then raise exception 'Assinatura alterada; atualize a seleção' using errcode='P0001'; end if;
    perform security_internal.exigir_adequacao(v_user);
    select * into strict r from security_internal.resumo_adequacao(v_user);
    if p_recurso='categorias' then
        v_id_uuid:=p_cadastro_id::uuid;
        select ativo into v_ativo from public.categorias where user_id=v_user and id=v_id_uuid;
        if not found then raise exception 'Cadastro não encontrado' using errcode='P0001'; end if;
        if v_ativo then return jsonb_build_object('reativado',false); end if;
        if r.limite_categorias is not null and r.categorias_ativas>=r.limite_categorias then raise exception 'Sem vaga para reativar categoria' using errcode='P0001'; end if;
        update public.categorias set ativo=true where user_id=v_user and id=v_id_uuid;
    elsif p_recurso='formas_adicionais' then
        v_id_bigint:=p_cadastro_id::bigint;
        select ativo into v_ativo from public.formas_pagamento where user_id=v_user and id=v_id_bigint and ambiente='principal' and not security_internal.forma_padrao(nome);
        if not found then raise exception 'Cadastro não encontrado' using errcode='P0001'; end if;
        if v_ativo then return jsonb_build_object('reativado',false); end if;
        if r.limite_formas is not null and r.formas_ativas>=r.limite_formas then raise exception 'Sem vaga para reativar forma adicional' using errcode='P0001'; end if;
        update public.formas_pagamento set ativo=true where user_id=v_user and id=v_id_bigint;
    else
        v_id_bigint:=p_cadastro_id::bigint;
        select ativo into v_ativo from public.fontes_pagamento where user_id=v_user and id=v_id_bigint;
        if not found then raise exception 'Cadastro não encontrado' using errcode='P0001'; end if;
        if v_ativo then return jsonb_build_object('reativado',false); end if;
        if r.limite_fontes is not null and r.fontes_ativas>=r.limite_fontes then raise exception 'Sem vaga para reativar fonte' using errcode='P0001'; end if;
        update public.fontes_pagamento set ativo=true where user_id=v_user and id=v_id_bigint;
    end if;
    insert into public.historico_assinaturas(user_id,assinatura_id,tipo_evento,origem,motivo,detalhes)
    values(v_user,a.id,'regularizacao','usuario','Reativação de cadastro bloqueado',jsonb_build_object('acao','reativacao','recurso',p_recurso,'id',p_cadastro_id));
    return jsonb_build_object('reativado',true,'recurso',p_recurso,'id',p_cadastro_id);
end; $$;
revoke all on function security_internal.reativar_cadastro(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function security_internal.reativar_cadastro(uuid,text,text) to authenticated;

create function public.reativar_cadastro(p_assinatura_id uuid,p_recurso text,p_cadastro_id text)
returns jsonb language sql security invoker set search_path='' as $$
    select security_internal.reativar_cadastro(p_assinatura_id,p_recurso,p_cadastro_id)
$$;
revoke all on function public.reativar_cadastro(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.reativar_cadastro(uuid,text,text) to authenticated;

-- A reserva de novo áudio e qualquer novo consumo também exigem conformidade, sem
-- interromper a finalização de reservas anteriores (não abre novo consumo).
create or replace function security_internal.ciclo_para_consumo(p_user_id uuid) returns public.ciclos_assinatura
language plpgsql security invoker set search_path = '' as $$
declare
    v_assinatura public.assinaturas%rowtype;
    v_ciclo public.ciclos_assinatura%rowtype;
    v_agora timestamptz;
    v_inicio timestamptz;
    v_fim timestamptz;
begin
    v_assinatura := security_internal.bloquear_franquias(p_user_id);
    perform security_internal.exigir_adequacao(p_user_id);
    v_agora := clock_timestamp();
    if v_assinatura.id is null then raise exception 'Assinatura vigente não encontrada' using errcode='P0001'; end if;
    select * into v_ciclo from public.ciclos_assinatura
    where assinatura_id=v_assinatura.id and user_id=p_user_id and encerrado_em is null for update;
    if v_ciclo.id is null or v_ciclo.inicio_ciclo > v_agora then raise exception 'Ciclo indisponível' using errcode='P0001'; end if;
    if v_assinatura.tipo_ciclo = 'calendario' and v_assinatura.status='ativa' and v_ciclo.fim_ciclo <= v_agora then
        v_inicio := date_trunc('month', v_agora at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
        v_fim := (date_trunc('month', v_agora at time zone 'America/Sao_Paulo') + interval '1 month') at time zone 'America/Sao_Paulo';
        update public.ciclos_assinatura set encerrado_em=v_ciclo.fim_ciclo where id=v_ciclo.id;
        insert into public.ciclos_assinatura(assinatura_id,user_id,inicio_ciclo,fim_ciclo,limite_audios,limite_movimentacoes)
        values(v_assinatura.id,p_user_id,v_inicio,v_fim,v_assinatura.limite_audios,v_assinatura.limite_movimentacoes)
        returning * into v_ciclo;
        insert into public.historico_assinaturas(user_id,assinatura_id,tipo_evento,origem,motivo)
        values(p_user_id,v_assinatura.id,'renovacao','sistema','Novo mês calendário');
    elsif v_assinatura.status = 'tolerancia' then
        if v_assinatura.fim_tolerancia is null or v_agora >= v_assinatura.fim_tolerancia then
            raise exception 'Período de tolerância encerrado' using errcode='P0001';
        end if;
        -- Mantém o saldo antigo, não concede nova franquia antes do pagamento.
    elsif v_assinatura.status <> 'ativa' or v_ciclo.fim_ciclo <= v_agora then
        raise exception 'Ciclo expirado ou aguardando renovação' using errcode='P0001';
    end if;
    return v_ciclo;
end; $$;

-- Verifica a nova quantidade antes de consultar o ciclo, conservando a mensagem específica
-- de limite atingido e impedindo que um excesso transitório se transforme em regularização.
create or replace function security_internal.validar_limite_cadastro(p_user_id uuid, p_recurso text) returns void
language plpgsql security invoker set search_path = '' as $$
declare v_assinatura public.assinaturas%rowtype; v_limite integer; v_total bigint;
begin
    perform security_internal.bloquear_franquias(p_user_id);
    select * into strict v_assinatura from public.assinaturas where user_id=p_user_id and encerrada_em is null;
    case p_recurso
        when 'categorias' then
            v_limite := v_assinatura.limite_categorias;
            select count(*) into v_total from public.categorias where user_id=p_user_id and ativo;
        when 'formas_pagamento' then
            v_limite := v_assinatura.limite_formas_adicionais;
            select count(*) into v_total from public.formas_pagamento where user_id=p_user_id and ambiente='principal' and ativo and not security_internal.forma_padrao(nome);
        when 'fontes_pagamento' then
            v_limite := v_assinatura.limite_fontes;
            select count(*) into v_total from public.fontes_pagamento where user_id=p_user_id and ativo;
        else raise exception 'Recurso inválido' using errcode='22023';
    end case;
    if v_limite is not null and v_total > v_limite then
        raise exception 'Limite de % atingido (%). Exclua um cadastro ou altere seu plano.', p_recurso, v_limite using errcode='P0001';
    end if;
    perform security_internal.ciclo_para_consumo(p_user_id);
end; $$;

-- O painel pode detectar a pendência sem confundir vigência do ciclo com adequação.
create or replace function public.consultar_franquias() returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_ass public.assinaturas%rowtype; v_ciclo public.ciclos_assinatura%rowtype; v_agora timestamptz := clock_timestamp();
    v_inicio timestamptz; v_fim timestamptz; v_audios integer; v_reservas integer; v_mov integer;
    v_limite_audio integer; v_limite_mov integer; v_cat bigint; v_formas bigint; v_fontes bigint; v_valido boolean;
begin
    select * into v_ass from public.assinaturas where user_id=(select auth.uid()) and encerrada_em is null;
    if not found then return null; end if;
    select * into v_ciclo from public.ciclos_assinatura where assinatura_id=v_ass.id and encerrado_em is null;
    if not found then return null; end if;
    v_inicio:=v_ciclo.inicio_ciclo; v_fim:=v_ciclo.fim_ciclo; v_audios:=v_ciclo.audios_consumidos;
    v_reservas:=v_ciclo.audios_reservados; v_mov:=v_ciclo.movimentacoes_consumidas;
    v_limite_audio:=v_ciclo.limite_audios; v_limite_mov:=v_ciclo.limite_movimentacoes;
    v_valido:=v_inicio<=v_agora and ((v_ass.status='ativa' and v_agora<v_fim) or (v_ass.status='tolerancia' and v_agora<v_ass.fim_tolerancia));
    if v_ass.tipo_ciclo='calendario' and v_ass.status='ativa' and v_fim<=v_agora then
        v_inicio:=date_trunc('month',v_agora at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
        v_fim:=(date_trunc('month',v_agora at time zone 'America/Sao_Paulo')+interval '1 month') at time zone 'America/Sao_Paulo';
        v_audios:=0; v_reservas:=0; v_mov:=0; v_limite_audio:=v_ass.limite_audios; v_limite_mov:=v_ass.limite_movimentacoes; v_valido:=true;
    end if;
    select count(*) into v_cat from public.categorias where user_id=v_ass.user_id and ativo;
    select count(*) into v_formas from public.formas_pagamento where user_id=v_ass.user_id and ambiente='principal' and ativo and not security_internal.forma_padrao(nome);
    select count(*) into v_fontes from public.fontes_pagamento where user_id=v_ass.user_id and ativo;
    return jsonb_build_object('plano_id',v_ass.plano_id,'inicio_ciclo',v_inicio,'fim_ciclo',v_fim,'ciclo_valido',v_valido,'status',v_ass.status,
        'duracao_max_audio_segundos',v_ass.duracao_max_audio_segundos,'acesso_relatorios',v_ass.acesso_relatorios and v_valido and security_internal.usuario_conforme(),
        'precisa_adequacao',not security_internal.usuario_conforme(),'acesso_operacional',v_valido and security_internal.usuario_conforme(),
        'audios',jsonb_build_object('limite',v_limite_audio,'consumidos',v_audios,'reservados',v_reservas,'disponiveis',v_limite_audio-v_audios-v_reservas),
        'movimentacoes',jsonb_build_object('limite',v_limite_mov,'consumidas',v_mov,'disponiveis',v_limite_mov-v_mov),
        'categorias',jsonb_build_object('limite',v_ass.limite_categorias,'ativas',v_cat),
        'formas_adicionais',jsonb_build_object('limite',v_ass.limite_formas_adicionais,'ativas',v_formas),
        'fontes',jsonb_build_object('limite',v_ass.limite_fontes,'ativas',v_fontes));
end; $$;

