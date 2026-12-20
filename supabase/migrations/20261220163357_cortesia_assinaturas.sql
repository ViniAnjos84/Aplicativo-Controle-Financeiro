-- Cortesia administrativa: não é um plano comercial nem um pagamento.
-- O contrato e o período atual são preservados quando concedida a cortesia.
alter table public.assinaturas
    add column cortesia boolean not null default false,
    add column fim_cortesia timestamptz,
    add constraint assinaturas_cortesia_check check (
        (not cortesia and fim_cortesia is null)
        or (cortesia and origem='administrativa' and tipo_ciclo='assinatura'
            and valor_contratado_centavos is not distinct from 0
            and status<>'tolerancia' and inicio_tolerancia is null
            and cancelamento_agendado_em is null and plano_agendado_id is null
            and (fim_cortesia is null or fim_cortesia>inicio_em)));
create index assinaturas_cortesia_fim_idx on public.assinaturas(fim_cortesia)
    where cortesia and encerrada_em is null and fim_cortesia is not null;

alter table public.historico_assinaturas drop constraint historico_assinaturas_tipo_evento_check;
alter table public.historico_assinaturas add constraint historico_assinaturas_tipo_evento_check check (tipo_evento in
    ('provisionamento','atribuicao_administrativa','contratacao','upgrade','downgrade','renovacao',
     'cancelamento_solicitado','cancelamento_revogado','cancelamento','inadimplencia','regularizacao',
     'downgrade_agendado','downgrade_revogado','cortesia_concedida','cortesia_alterada','cortesia_renovada','cortesia_expirada','cortesia_revogada'));

-- Somente o proprietário/SQL Editor pode conceder ou revogar. O backend continua
-- operando nas colunas comerciais anteriores, sem poder escrever os dois novos campos.
revoke insert,update on public.assinaturas from public,anon,authenticated,service_role;
do $$
declare cols text;
begin
    select string_agg(format('%I',column_name),', ' order by ordinal_position) into cols
    from information_schema.columns where table_schema='public' and table_name='assinaturas'
        and column_name not in ('cortesia','fim_cortesia');
    execute format('grant insert (%s), update (%s) on public.assinaturas to service_role',cols,cols);
end; $$;

-- Calcula o período atual pela âncora original, inclusive após meses sem uso.
-- Função pura: não consulta nem modifica dados e pode ser usada no resumo de limites.
create function security_internal.periodo_cortesia(p_ancora timestamptz,p_agora timestamptz)
returns table(inicio timestamptz,fim timestamptz)
language plpgsql immutable security invoker set search_path='' as $$
declare v_mes integer;
begin
    v_mes:=(extract(year from p_agora at time zone 'America/Sao_Paulo')::int-extract(year from p_ancora at time zone 'America/Sao_Paulo')::int)*12
        +extract(month from p_agora at time zone 'America/Sao_Paulo')::int-extract(month from p_ancora at time zone 'America/Sao_Paulo')::int;
    inicio:=((p_ancora at time zone 'America/Sao_Paulo')+make_interval(months=>v_mes)) at time zone 'America/Sao_Paulo';
    if inicio>p_agora then
        v_mes:=v_mes-1;
        inicio:=((p_ancora at time zone 'America/Sao_Paulo')+make_interval(months=>v_mes)) at time zone 'America/Sao_Paulo';
    end if;
    fim:=((p_ancora at time zone 'America/Sao_Paulo')+make_interval(months=>v_mes+1)) at time zone 'America/Sao_Paulo';
    return next;
end; $$;
revoke all on function security_internal.periodo_cortesia(timestamptz,timestamptz) from public,anon,authenticated,service_role;
grant execute on function security_internal.periodo_cortesia(timestamptz,timestamptz) to authenticated,service_role;


create or replace function security_internal.retornar_gratuito(p_user uuid,p_anterior uuid,p_ciclo uuid,p_efetivo timestamptz,p_agora timestamptz,p_cancelado boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare p public.planos%rowtype; a_id uuid; c_id uuid; v_inicio timestamptz; v_cortesia boolean;
begin
    select * into strict p from public.planos where codigo='gratuito' and vigente;
    select cortesia into strict v_cortesia from public.assinaturas where id=p_anterior and user_id=p_user;
    update public.ciclos_assinatura set encerrado_em=case when v_cortesia then least(p_efetivo,fim_ciclo) else p_efetivo end where id=p_ciclo and user_id=p_user;
    update public.assinaturas set status='encerrada',encerrada_em=p_efetivo where id=p_anterior and user_id=p_user;
    insert into public.assinaturas(user_id,plano_id,status,origem,tipo_ciclo,valor_contratado_centavos,
        limite_audios,limite_movimentacoes,limite_formas_adicionais,limite_fontes,limite_categorias,
        duracao_max_audio_segundos,acesso_relatorios,tipo_suporte,inicio_em)
    values(p_user,p.id,'ativa','gratuito','calendario',0,p.limite_audios,p.limite_movimentacoes,p.limite_formas_adicionais,
        p.limite_fontes,p.limite_categorias,p.duracao_max_audio_segundos,p.acesso_relatorios,p.tipo_suporte,p_efetivo)
    returning id into a_id;
    v_inicio:=date_trunc('month',p_agora at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
    insert into public.ciclos_assinatura(assinatura_id,user_id,inicio_ciclo,fim_ciclo,limite_audios,limite_movimentacoes)
    values(a_id,p_user,v_inicio,security_internal.proximo_vencimento(v_inicio,v_inicio),p.limite_audios,p.limite_movimentacoes)
    returning id into c_id;
    perform security_internal.reconciliar_gratuito(p_user,c_id);
    insert into public.historico_assinaturas(user_id,assinatura_id,assinatura_anterior_id,tipo_evento,origem,motivo)
    values(p_user,a_id,p_anterior,case when v_cortesia and p_cancelado then 'cortesia_revogada' when v_cortesia then 'cortesia_expirada'
             when p_cancelado then 'cancelamento' else 'downgrade' end,
        case when v_cortesia and p_cancelado then 'administrador' else 'sistema' end,
        case when v_cortesia and p_cancelado then 'Cortesia revogada pelo administrador'
             when v_cortesia then 'Prazo de cortesia encerrado'
             when p_cancelado then 'Cancelamento ao fim do ciclo' else 'Tolerância de pagamento encerrada' end);
    return a_id;
end; $$;

create or replace function security_internal.processar_vencimento(p_user uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype; v_agora timestamptz; v_inicio timestamptz; v_fim timestamptz;
begin
    a:=security_internal.bloquear_franquias(p_user);
    v_agora:=clock_timestamp();
    if a.id is null or a.tipo_ciclo='calendario' then return a.id; end if;
    select * into strict c from public.ciclos_assinatura where assinatura_id=a.id and encerrado_em is null;
    if a.cortesia then
        if a.fim_cortesia is not null and v_agora>=a.fim_cortesia then
            return security_internal.retornar_gratuito(p_user,a.id,c.id,a.fim_cortesia,v_agora,false);
        end if;
        if v_agora<c.fim_ciclo then return a.id; end if;
        select inicio,fim into strict v_inicio,v_fim
        from security_internal.periodo_cortesia(coalesce(a.ancora_cobranca,a.inicio_em),v_agora);
        update public.ciclos_assinatura set encerrado_em=c.fim_ciclo where id=c.id;
        insert into public.ciclos_assinatura(assinatura_id,user_id,inicio_ciclo,fim_ciclo,limite_audios,limite_movimentacoes)
        values(a.id,p_user,v_inicio,v_fim,a.limite_audios,a.limite_movimentacoes);
        update public.assinaturas set revisao_comercial=revisao_comercial+1 where id=a.id;
        insert into public.historico_assinaturas(user_id,assinatura_id,tipo_evento,origem,motivo,detalhes)
        values(p_user,a.id,'cortesia_renovada','sistema','Renovação mensal sem cobrança',jsonb_build_object('inicio_ciclo',v_inicio,'fim_ciclo',v_fim));
        return a.id;
    end if;
    if v_agora<c.fim_ciclo then return a.id; end if;
    if a.cancelamento_agendado_em is not null then
        return security_internal.retornar_gratuito(p_user,a.id,c.id,c.fim_ciclo,v_agora,true);
    end if;
    if a.status='ativa' then
        update public.assinaturas set status='tolerancia',inicio_tolerancia=c.fim_ciclo,fim_tolerancia=c.fim_ciclo+interval '72 hours'
        where id=a.id returning * into a;
        insert into public.historico_assinaturas(user_id,assinatura_id,tipo_evento,origem,motivo)
        values(p_user,a.id,'inadimplencia','sistema','Pagamento pendente; tolerância de 72 horas');
    end if;
    if v_agora>=a.fim_tolerancia then
        return security_internal.retornar_gratuito(p_user,a.id,c.id,a.fim_tolerancia,v_agora,false);
    end if;
    return a.id;
end; $$;

create or replace function security_internal.assinatura_vigente(p_user uuid) returns boolean
language sql volatile security invoker set search_path='' as $$
    select exists(select 1 from public.assinaturas a join public.ciclos_assinatura c on c.assinatura_id=a.id
       where a.user_id=p_user and a.encerrada_em is null and c.encerrado_em is null and c.inicio_ciclo<=clock_timestamp()
       and ((a.cortesia and a.status='ativa' and (a.fim_cortesia is null or a.fim_cortesia>clock_timestamp()))
         or (not a.cortesia and ((a.tipo_ciclo='calendario' and a.status='ativa')
         or (a.status='ativa' and c.fim_ciclo>clock_timestamp())
         or (a.status='tolerancia' and a.fim_tolerancia>clock_timestamp())))))
$$;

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
    if v_assinatura.cortesia and v_ciclo.fim_ciclo<=v_agora then
        perform security_internal.processar_vencimento(p_user_id);
        select * into strict v_ciclo from public.ciclos_assinatura
        where assinatura_id=v_assinatura.id and user_id=p_user_id and encerrado_em is null for update;
    elsif v_assinatura.tipo_ciclo = 'calendario' and v_assinatura.status='ativa' and v_ciclo.fim_ciclo <= v_agora then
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
    if v_ass.cortesia then
        v_valido:=v_ass.status='ativa' and v_inicio<=v_agora
            and (v_ass.fim_cortesia is null or v_agora<v_ass.fim_cortesia);
        if v_valido and v_fim<=v_agora then
            select inicio,fim into strict v_inicio,v_fim
            from security_internal.periodo_cortesia(coalesce(v_ass.ancora_cobranca,v_ass.inicio_em),v_agora);
            v_audios:=0; v_reservas:=0; v_mov:=0; v_limite_audio:=v_ass.limite_audios; v_limite_mov:=v_ass.limite_movimentacoes;
        end if;
    elsif v_ass.tipo_ciclo='calendario' and v_ass.status='ativa' and v_fim<=v_agora then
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

create or replace function public.processar_vencimentos(p_limite integer default 100) returns integer
language plpgsql security invoker set search_path='' as $$
declare u uuid; v_total integer:=0;
begin
    if p_limite is null or p_limite not between 1 and 1000 then raise exception 'Lote inválido' using errcode='22023'; end if;
    for u in select a.user_id from public.assinaturas a join public.ciclos_assinatura c on c.assinatura_id=a.id and c.encerrado_em is null
      where a.encerrada_em is null and a.tipo_ciclo='assinatura'
        and ((a.status='ativa' and c.fim_ciclo<=clock_timestamp()) or (a.status='tolerancia' and a.fim_tolerancia<=clock_timestamp())
            or (a.cortesia and a.fim_cortesia<=clock_timestamp()))
      order by least(coalesce(a.fim_tolerancia,c.fim_ciclo),a.fim_cortesia),a.user_id limit p_limite
    loop
        -- Não segura locks de linhas antes do lock de conta; evita inversão com consumo.
        if pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('assinaturas:'||u::text,0)) then
            perform security_internal.processar_vencimento(u);
            v_total:=v_total+1;
        end if;
    end loop;
    return v_total;
end; $$;

create or replace function security_internal.agendar_alteracao_assinatura(p_assinatura uuid,p_destino text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype;
    p public.planos%rowtype; v_codigo text; v_evento text; v_agora timestamptz;
begin
    if u is null or not coalesce(security_internal.sessao_mfa_valida(),false)
        or coalesce(security_internal.senha_inicial_pendente(),true) then raise exception 'Sessão não autorizada' using errcode='42501'; end if;
    a:=security_internal.bloquear_franquias(u); v_agora:=clock_timestamp();
    if a.id is null or a.id is distinct from p_assinatura or a.tipo_ciclo<>'assinatura' or a.status<>'ativa' then raise exception 'Assinatura paga ativa necessária' using errcode='P0001'; end if;
    if a.cortesia then raise exception 'Cortesia gerenciada exclusivamente pelo administrador' using errcode='42501'; end if;
    select * into strict c from public.ciclos_assinatura where assinatura_id=a.id and encerrado_em is null;
    if v_agora>=c.fim_ciclo then raise exception 'Prazo para alteração encerrado' using errcode='P0001'; end if;
    select codigo into strict v_codigo from public.planos where id=a.plano_id;
    if p_destino is null then
        if a.cancelamento_agendado_em is null and a.plano_agendado_id is null then return jsonb_build_object('alterado',false); end if;
        v_evento:=case when a.cancelamento_agendado_em is not null then 'cancelamento_revogado' else 'downgrade_revogado' end;
    elsif p_destino='gratuito' then
        if a.cancelamento_agendado_em is not null then return jsonb_build_object('alterado',false,'efetivo_em',c.fim_ciclo); end if;
        v_evento:='cancelamento_solicitado';
    else
        if not ((v_codigo='premium' and p_destino='plus') or (v_codigo='personalizavel' and p_destino in ('plus','premium'))) then
            raise exception 'Destino não é um downgrade permitido' using errcode='22023';
        end if;
        select * into strict p from public.planos where codigo=p_destino and vigente;
        if p.valor_centavos is null then raise exception 'Preço do plano ainda não definido' using errcode='P0001'; end if;
        if a.plano_agendado_id=p.id then return jsonb_build_object('alterado',false,'efetivo_em',c.fim_ciclo); end if;
        v_evento:='downgrade_agendado';
    end if;
    update public.assinaturas set cancelamento_agendado_em=case when p_destino='gratuito' then c.fim_ciclo end,
        plano_agendado_id=p.id,revisao_comercial=revisao_comercial+1 where id=a.id;
    insert into public.historico_assinaturas(user_id,assinatura_id,tipo_evento,origem,detalhes)
    values(u,a.id,v_evento,'usuario',jsonb_build_object('destino',p_destino,'efetivo_em',c.fim_ciclo));
    return jsonb_build_object('alterado',true,'destino',p_destino,'efetivo_em',c.fim_ciclo);
end; $$;

create or replace function public.preparar_cobranca_assinatura(p_user uuid,p_destino text default null,p_condicoes jsonb default null)
returns public.solicitacoes_assinatura
language plpgsql security invoker set search_path='' as $$
declare a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype; p public.planos%rowtype;
    n public.assinaturas%rowtype; s public.solicitacoes_assinatura%rowtype;
    v_codigo text; v_tipo text; v_agora timestamptz; v_validade timestamptz; v_credito integer:=0;
begin
    a:=security_internal.bloquear_franquias(p_user); v_agora:=clock_timestamp();
    if a.id is null then raise exception 'Assinatura não encontrada'; end if;
    if a.cortesia then raise exception 'Assinatura de cortesia não gera cobranças' using errcode='P0001'; end if;
    select * into strict c from public.ciclos_assinatura where assinatura_id=a.id and encerrado_em is null;
    select codigo into strict v_codigo from public.planos where id=a.plano_id;
    if p_destino is null then
        if p_condicoes is not null or a.tipo_ciclo<>'assinatura' or a.cancelamento_agendado_em is not null
            or v_agora>=c.fim_ciclo+interval '72 hours' then raise exception 'Renovação não disponível'; end if;
        v_validade:=c.fim_ciclo+interval '72 hours';
        if a.plano_agendado_id is null then
            v_tipo:='renovacao'; n:=a;
        else
            v_tipo:='downgrade'; select * into strict p from public.planos where id=a.plano_agendado_id;
        end if;
    else
        if a.status<>'ativa' or (a.tipo_ciclo='assinatura' and v_agora>=c.fim_ciclo) then raise exception 'Sincronize ou regularize o pagamento antes de contratar'; end if;
        if not ((v_codigo='gratuito' and p_destino in ('plus','premium','personalizavel'))
            or (v_codigo='plus' and p_destino in ('premium','personalizavel'))
            or (v_codigo='premium' and p_destino='personalizavel')) then raise exception 'Upgrade não permitido'; end if;
        v_tipo:=case when v_codigo='gratuito' then 'contratacao' else 'upgrade' end;
        select * into strict p from public.planos where codigo=p_destino and vigente;
        v_validade:=v_agora+interval '15 minutes';
        if a.tipo_ciclo='assinatura' then
            if a.valor_contratado_centavos is null then raise exception 'Contrato anterior sem preço definido'; end if;
            v_validade:=least(v_validade,c.fim_ciclo);
            v_credito:=greatest(0,round(a.valor_contratado_centavos::numeric *
                extract(epoch from c.fim_ciclo-v_agora)/extract(epoch from c.fim_ciclo-c.inicio_ciclo))::integer);
        end if;
    end if;
    if v_tipo<>'renovacao' then
        n.plano_id:=p.id; n.valor_contratado_centavos:=p.valor_centavos; n.limite_audios:=p.limite_audios;
        n.limite_movimentacoes:=p.limite_movimentacoes; n.limite_formas_adicionais:=p.limite_formas_adicionais;
        n.limite_fontes:=p.limite_fontes; n.limite_categorias:=p.limite_categorias;
        n.duracao_max_audio_segundos:=p.duracao_max_audio_segundos; n.acesso_relatorios:=p.acesso_relatorios; n.tipo_suporte:=p.tipo_suporte;
        if p.codigo='personalizavel' then
            if p_condicoes is null or jsonb_typeof(p_condicoes)<>'object' or not(p_condicoes ?& array[
                'valor_centavos','limite_audios','limite_movimentacoes','limite_formas_adicionais','limite_fontes','limite_categorias','acesso_relatorios','tipo_suporte'])
                then raise exception 'Informe todas as condições negociadas'; end if;
            n:=jsonb_populate_record(n,jsonb_build_object('valor_contratado_centavos',p_condicoes->'valor_centavos',
                'limite_audios',p_condicoes->'limite_audios','limite_movimentacoes',p_condicoes->'limite_movimentacoes',
                'limite_formas_adicionais',p_condicoes->'limite_formas_adicionais','limite_fontes',p_condicoes->'limite_fontes',
                'limite_categorias',p_condicoes->'limite_categorias','acesso_relatorios',p_condicoes->'acesso_relatorios','tipo_suporte',p_condicoes->'tipo_suporte'));
        elsif p_condicoes is not null then raise exception 'Condições individuais são exclusivas do Personalizável'; end if;
    end if;
    if n.valor_contratado_centavos is null or n.valor_contratado_centavos<0 or n.acesso_relatorios is null
        or n.tipo_suporte is null or n.tipo_suporte not in ('email','whatsapp','personalizado')
        or least(n.limite_audios,n.limite_movimentacoes,n.limite_formas_adicionais,n.limite_fontes,n.limite_categorias)<0
        then raise exception 'Preço ou condições comerciais não definidos ou inválidos'; end if;
    insert into public.solicitacoes_assinatura(user_id,assinatura_origem_id,ciclo_origem_id,revisao_origem,plano_destino_id,
        tipo,condicoes,preco_centavos,credito_centavos,criada_em,valida_ate)
    values(p_user,a.id,c.id,a.revisao_comercial,n.plano_id,v_tipo,
      jsonb_build_object('limite_audios',n.limite_audios,'limite_movimentacoes',n.limite_movimentacoes,
      'limite_formas_adicionais',n.limite_formas_adicionais,'limite_fontes',n.limite_fontes,'limite_categorias',n.limite_categorias,
      'duracao_max_audio_segundos',n.duracao_max_audio_segundos,'acesso_relatorios',n.acesso_relatorios,'tipo_suporte',n.tipo_suporte),
      n.valor_contratado_centavos,least(v_credito,n.valor_contratado_centavos),v_agora,v_validade) returning * into s;
    return s;
end; $$;

create or replace function public.confirmar_pagamento_assinatura(p_solicitacao uuid,p_referencia text,p_total_centavos integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.solicitacoes_assinatura%rowtype; a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype;
    n public.assinaturas%rowtype; v_agora timestamptz; v_inicio timestamptz; v_ancora timestamptz; a_id uuid; c_id uuid;
begin
    if p_referencia is null or length(btrim(p_referencia)) not between 1 and 200 or p_total_centavos is null
        then raise exception 'Referência e valor confirmado obrigatórios'; end if;
    select * into strict s from public.solicitacoes_assinatura where id=p_solicitacao;
    a:=security_internal.bloquear_franquias(s.user_id); v_agora:=clock_timestamp();
    select * into strict s from public.solicitacoes_assinatura where id=p_solicitacao for update;
    if s.total_centavos<>p_total_centavos then raise exception 'Valor confirmado divergente'; end if;
    if s.confirmada_em is not null then
        if s.referencia_pagamento<>p_referencia then raise exception 'Solicitação já confirmada com outra referência'; end if;
        return jsonb_build_object('nova_confirmacao',false,'assinatura_id',s.assinatura_resultante_id,'ciclo_id',s.ciclo_resultante_id);
    end if;
    if a.cortesia then raise exception 'Assinatura de cortesia não aceita pagamentos' using errcode='P0001'; end if;
    if exists(select 1 from public.solicitacoes_assinatura where referencia_pagamento=p_referencia) then raise exception 'Referência de pagamento já utilizada'; end if;
    select * into c from public.ciclos_assinatura where assinatura_id=a.id and encerrado_em is null;
    if a.id is distinct from s.assinatura_origem_id or c.id is distinct from s.ciclo_origem_id
        or a.revisao_comercial<>s.revisao_origem or v_agora>=s.valida_ate then raise exception 'Solicitação expirada ou assinatura alterada'; end if;
    if s.tipo in ('renovacao','downgrade') then
        if v_agora<c.fim_ciclo then raise exception 'Renovação só pode ser efetivada a partir do vencimento'; end if;
        if a.cancelamento_agendado_em is not null or v_agora>=c.fim_ciclo+interval '72 hours' then raise exception 'Renovação indisponível'; end if;
        v_inicio:=c.fim_ciclo; v_ancora:=coalesce(a.ancora_cobranca,a.inicio_em);
    else
        if a.status<>'ativa' or (a.tipo_ciclo='assinatura' and v_agora>=c.fim_ciclo) then raise exception 'Contrato anterior vencido'; end if;
        v_inicio:=v_agora; v_ancora:=v_agora;
    end if;
    n:=jsonb_populate_record(null::public.assinaturas,s.condicoes);
    update public.ciclos_assinatura set encerrado_em=v_inicio where id=c.id;
    if s.tipo='renovacao' then
        a_id:=a.id;
        update public.assinaturas set status='ativa',inicio_tolerancia=null,fim_tolerancia=null,ancora_cobranca=v_ancora,
            revisao_comercial=revisao_comercial+1 where id=a.id;
    else
        update public.assinaturas set status='encerrada',encerrada_em=v_inicio where id=a.id;
        insert into public.assinaturas(user_id,plano_id,status,origem,tipo_ciclo,valor_contratado_centavos,
            limite_audios,limite_movimentacoes,limite_formas_adicionais,limite_fontes,limite_categorias,
            duracao_max_audio_segundos,acesso_relatorios,tipo_suporte,inicio_em,ancora_cobranca)
        values(s.user_id,s.plano_destino_id,'ativa','gateway','assinatura',s.preco_centavos,n.limite_audios,n.limite_movimentacoes,
            n.limite_formas_adicionais,n.limite_fontes,n.limite_categorias,n.duracao_max_audio_segundos,n.acesso_relatorios,n.tipo_suporte,v_inicio,v_ancora)
        returning id into a_id;
    end if;
    insert into public.ciclos_assinatura(assinatura_id,user_id,inicio_ciclo,fim_ciclo,limite_audios,limite_movimentacoes)
    values(a_id,s.user_id,v_inicio,security_internal.proximo_vencimento(v_ancora,v_inicio),n.limite_audios,n.limite_movimentacoes) returning id into c_id;
    update public.solicitacoes_assinatura set confirmada_em=v_agora,referencia_pagamento=p_referencia,
        assinatura_resultante_id=a_id,ciclo_resultante_id=c_id where id=s.id;
    insert into public.historico_assinaturas(user_id,assinatura_id,assinatura_anterior_id,tipo_evento,origem,detalhes)
    values(s.user_id,a_id,case when a_id<>a.id then a.id end,s.tipo,'gateway',
        jsonb_build_object('solicitacao_id',s.id,'preco_centavos',s.preco_centavos,'credito_centavos',s.credito_centavos,'total_centavos',s.total_centavos,
        'inicio_ciclo',v_inicio));
    return jsonb_build_object('nova_confirmacao',true,'assinatura_id',a_id,'ciclo_id',c_id);
end; $$;

-- A concessão sobre um plano pago administrativo ativo evita mexer em um contrato
-- do gateway. Para outras contas: atribuir o plano por SQL Editor antes de conceder.
create function security_internal.conceder_cortesia(p_user uuid,p_fim timestamptz default null,p_motivo text default 'Cortesia administrativa')
returns uuid language plpgsql security invoker set search_path='' as $$
declare a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype; v_agora timestamptz;
begin
    if p_motivo is null or length(btrim(p_motivo)) not between 1 and 500 then
        raise exception 'Motivo obrigatório' using errcode='22023';
    end if;
    a:=security_internal.bloquear_franquias(p_user);
    v_agora:=clock_timestamp();
    if p_fim is not null and (not isfinite(p_fim) or p_fim<=v_agora) then
        raise exception 'Fim da cortesia deve ser uma data futura ou nulo' using errcode='22023';
    end if;
    if a.id is null or a.origem<>'administrativa' or a.tipo_ciclo<>'assinatura' or a.status<>'ativa'
        or not security_internal.assinatura_vigente(p_user) then
        raise exception 'Plano pago administrativo ativo necessário' using errcode='P0001';
    end if;
    if a.cortesia and a.fim_cortesia is not distinct from p_fim then return a.id; end if;
    update public.assinaturas set cortesia=true,fim_cortesia=p_fim,valor_contratado_centavos=0,
        ancora_cobranca=coalesce(ancora_cobranca,inicio_em),cancelamento_agendado_em=null,plano_agendado_id=null,
        inicio_tolerancia=null,fim_tolerancia=null,revisao_comercial=revisao_comercial+1 where id=a.id;
    insert into public.historico_assinaturas(user_id,assinatura_id,tipo_evento,origem,motivo,detalhes)
    values(p_user,a.id,case when a.cortesia then 'cortesia_alterada' else 'cortesia_concedida' end,'administrador',p_motivo,
        jsonb_build_object('fim_cortesia',p_fim,'fim_anterior',a.fim_cortesia,'valor_anterior_centavos',a.valor_contratado_centavos));
    return a.id;
end; $$;

-- Revogação explícita: retorna ao Gratuito, preservando o histórico e aplicando
-- a regularização já existente. Sem cobrança retroativa ou tácita.
create function security_internal.revogar_cortesia(p_user uuid,p_motivo text default 'Cortesia revogada pelo administrador')
returns uuid language plpgsql security invoker set search_path='' as $$
declare a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype; v_agora timestamptz; v_nova uuid;
begin
    if p_motivo is null or length(btrim(p_motivo)) not between 1 and 500 then
        raise exception 'Motivo obrigatório' using errcode='22023';
    end if;
    a:=security_internal.bloquear_franquias(p_user);
    if a.id is null or not a.cortesia then raise exception 'Cortesia ativa não encontrada' using errcode='P0001'; end if;
    v_agora:=clock_timestamp();
    select * into strict c from public.ciclos_assinatura where assinatura_id=a.id and encerrado_em is null;
    if a.fim_cortesia is not null and v_agora>=a.fim_cortesia then
        return security_internal.retornar_gratuito(p_user,a.id,c.id,a.fim_cortesia,v_agora,false);
    end if;
    v_nova:=security_internal.retornar_gratuito(p_user,a.id,c.id,v_agora,v_agora,true);
    update public.historico_assinaturas set motivo=p_motivo
    where assinatura_id=v_nova and assinatura_anterior_id=a.id and tipo_evento='cortesia_revogada';
    return v_nova;
end; $$;
revoke all on function security_internal.conceder_cortesia(uuid,timestamptz,text),
    security_internal.revogar_cortesia(uuid,text) from public,anon,authenticated,service_role;

