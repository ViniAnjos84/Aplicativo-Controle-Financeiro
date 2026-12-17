-- Etapa 4: ciclo comercial mensal, independente do futuro gateway de pagamento.
alter table public.assinaturas
    add column ancora_cobranca timestamptz,
    add column plano_agendado_id uuid references public.planos(id),
    add column revisao_comercial bigint not null default 0 check (revisao_comercial>=0);
update public.assinaturas set ancora_cobranca=inicio_em where tipo_ciclo='assinatura';
create index assinaturas_plano_agendado_idx on public.assinaturas(plano_agendado_id) where plano_agendado_id is not null;
create index assinaturas_tolerancia_vencimento_idx on public.assinaturas(fim_tolerancia) where encerrada_em is null and status='tolerancia';
create index ciclos_vencimento_aberto_idx on public.ciclos_assinatura(fim_ciclo) where encerrado_em is null;

alter table public.historico_assinaturas drop constraint historico_assinaturas_tipo_evento_check;
alter table public.historico_assinaturas add constraint historico_assinaturas_tipo_evento_check check (tipo_evento in
    ('provisionamento','atribuicao_administrativa','contratacao','upgrade','downgrade','renovacao',
     'cancelamento_solicitado','cancelamento_revogado','cancelamento','inadimplencia','regularizacao','downgrade_agendado','downgrade_revogado'));

-- Proposta imutável de cobrança: preço e condições congelados, valores em centavos.
-- Somente o backend confiável cria/valida cobranças; a aplicação lê as próprias.
create table public.solicitacoes_assinatura (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    assinatura_origem_id uuid not null,
    ciclo_origem_id uuid not null,
    revisao_origem bigint not null,
    plano_destino_id uuid not null references public.planos(id),
    tipo text not null check (tipo in ('contratacao','upgrade','renovacao','downgrade')),
    condicoes jsonb not null check (jsonb_typeof(condicoes)='object'),
    preco_centavos integer not null check(preco_centavos>=0),
    credito_centavos integer not null default 0 check(credito_centavos>=0 and credito_centavos<=preco_centavos),
    total_centavos integer generated always as (preco_centavos-credito_centavos) stored,
    criada_em timestamptz not null,
    valida_ate timestamptz not null check(valida_ate>criada_em),
    confirmada_em timestamptz,
    referencia_pagamento text unique check (referencia_pagamento is null or length(btrim(referencia_pagamento)) between 1 and 200),
    assinatura_resultante_id uuid,
    ciclo_resultante_id uuid,
    foreign key (assinatura_origem_id,user_id) references public.assinaturas(id,user_id) on delete cascade,
    foreign key (ciclo_origem_id,user_id) references public.ciclos_assinatura(id,user_id) on delete cascade,
    foreign key (assinatura_resultante_id,user_id) references public.assinaturas(id,user_id) on delete cascade,
    foreign key (ciclo_resultante_id,user_id) references public.ciclos_assinatura(id,user_id) on delete cascade,
    check ((confirmada_em is null and referencia_pagamento is null and assinatura_resultante_id is null and ciclo_resultante_id is null)
        or (confirmada_em is not null and referencia_pagamento is not null and assinatura_resultante_id is not null and ciclo_resultante_id is not null)),
    check (confirmada_em is null or (confirmada_em>=criada_em and confirmada_em<valida_ate))
);
create index solicitacoes_assinatura_usuario_idx on public.solicitacoes_assinatura(user_id,criada_em desc);
create index solicitacoes_assinatura_origem_idx on public.solicitacoes_assinatura(assinatura_origem_id,user_id);
create index solicitacoes_assinatura_ciclo_idx on public.solicitacoes_assinatura(ciclo_origem_id,user_id);
create index solicitacoes_assinatura_plano_idx on public.solicitacoes_assinatura(plano_destino_id);
create index solicitacoes_assinatura_resultante_idx on public.solicitacoes_assinatura(assinatura_resultante_id,user_id) where assinatura_resultante_id is not null;
create index solicitacoes_assinatura_ciclo_resultante_idx on public.solicitacoes_assinatura(ciclo_resultante_id,user_id) where ciclo_resultante_id is not null;
alter table public.solicitacoes_assinatura enable row level security;
revoke all on public.solicitacoes_assinatura from public,anon,authenticated,service_role;
grant select on public.solicitacoes_assinatura to authenticated;
grant select,insert,update on public.solicitacoes_assinatura to service_role;
create policy ler_proprias on public.solicitacoes_assinatura for select to authenticated using ((select auth.uid())=user_id);
create policy exigir_mfa_aal2 on public.solicitacoes_assinatura as restrictive for select to authenticated using ((select auth.jwt()->>'aal')='aal2');
create policy exigir_sessao_mfa_valida on public.solicitacoes_assinatura as restrictive for select to authenticated using ((select security_internal.sessao_mfa_valida()));
create policy exigir_troca_senha_inicial on public.solicitacoes_assinatura as restrictive for select to authenticated using (not (select security_internal.senha_inicial_pendente()));

-- A âncora preserva o dia contratado mesmo depois de fevereiro (31/01 -> 28/02 -> 31/03).
create function security_internal.proximo_vencimento(p_ancora timestamptz,p_inicio timestamptz)
returns timestamptz language sql immutable security invoker set search_path='' as $$
    select ((p_ancora at time zone 'America/Sao_Paulo') + make_interval(months =>
        (extract(year from p_inicio at time zone 'America/Sao_Paulo')::int-extract(year from p_ancora at time zone 'America/Sao_Paulo')::int)*12
        + extract(month from p_inicio at time zone 'America/Sao_Paulo')::int-extract(month from p_ancora at time zone 'America/Sao_Paulo')::int+1))
        at time zone 'America/Sao_Paulo'
$$;

-- Ao voltar ao Gratuito no mesmo mês, reusa-se o consumo real do mês, não as cópias
-- dos contadores. O histórico permite também reconciliar reservas ainda em processamento.
create function security_internal.reconciliar_gratuito(p_user uuid,p_ciclo uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare c public.ciclos_assinatura%rowtype; v_audio bigint; v_reserva bigint; v_mov bigint;
begin
    select * into strict c from public.ciclos_assinatura where id=p_ciclo and user_id=p_user;
    select coalesce(sum(h.quantidade) filter(where h.recurso='audio' and h.tipo_evento='consumo'),0),
        coalesce(sum(case when h.recurso='audio' then case when h.tipo_evento='reserva' then h.quantidade else -h.quantidade end else 0 end),0),
        coalesce(sum(h.quantidade) filter(where h.recurso='movimentacao'),0)
      into v_audio,v_reserva,v_mov
    from public.historico_consumo h
    join public.ciclos_assinatura cc on (cc.id,cc.user_id)=(h.ciclo_id,h.user_id)
    join public.assinaturas a on a.id=cc.assinatura_id
    where h.user_id=p_user and a.tipo_ciclo='calendario' and cc.inicio_ciclo=c.inicio_ciclo;
    -- Se uma futura versão reduzir o limite, o histórico permanece íntegro e o saldo fica esgotado.
    v_audio:=least(v_audio,c.limite_audios);
    v_reserva:=least(greatest(v_reserva,0),c.limite_audios-v_audio);
    update public.ciclos_assinatura set audios_consumidos=v_audio,audios_reservados=v_reserva,
        movimentacoes_consumidas=least(v_mov,c.limite_movimentacoes) where id=c.id;
end; $$;

create function security_internal.reconciliar_reserva_gratuito() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_ciclo uuid;
begin
    if new.recurso='audio' and new.tipo_evento in ('consumo','liberacao_reserva') then
        select atual.id into v_ciclo
        from public.ciclos_assinatura anterior
        join public.assinaturas antiga on antiga.id=anterior.assinatura_id
        join public.ciclos_assinatura atual on atual.user_id=anterior.user_id and atual.inicio_ciclo=anterior.inicio_ciclo
        join public.assinaturas aberta on aberta.id=atual.assinatura_id
        where anterior.id=new.ciclo_id and atual.encerrado_em is null and atual.id<>anterior.id
          and antiga.tipo_ciclo='calendario' and aberta.tipo_ciclo='calendario';
        if v_ciclo is not null then perform security_internal.reconciliar_gratuito(new.user_id,v_ciclo); end if;
    end if;
    return new;
end; $$;
create trigger controle_reconciliar_reservas after insert on public.historico_consumo
for each row execute function security_internal.reconciliar_reserva_gratuito();

-- Retorno ao Gratuito. Mantém os cadastros e vínculos históricos: a etapa 3 calcula a pendência.
create function security_internal.retornar_gratuito(p_user uuid,p_anterior uuid,p_ciclo uuid,p_efetivo timestamptz,p_agora timestamptz,p_cancelado boolean)
returns uuid language plpgsql security invoker set search_path='' as $$
declare p public.planos%rowtype; a_id uuid; c_id uuid; v_inicio timestamptz;
begin
    select * into strict p from public.planos where codigo='gratuito' and vigente;
    update public.ciclos_assinatura set encerrado_em=p_efetivo where id=p_ciclo and user_id=p_user;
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
    values(p_user,a_id,p_anterior,case when p_cancelado then 'cancelamento' else 'downgrade' end,'sistema',
        case when p_cancelado then 'Cancelamento ao fim do ciclo' else 'Tolerância de pagamento encerrada' end);
    return a_id;
end; $$;

-- Rotina idempotente, serializada com consumo, regularização e pagamentos.
create function security_internal.processar_vencimento(p_user uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype; v_agora timestamptz;
begin
    a:=security_internal.bloquear_franquias(p_user);
    v_agora:=clock_timestamp();
    if a.id is null or a.tipo_ciclo='calendario' then return a.id; end if;
    select * into strict c from public.ciclos_assinatura where assinatura_id=a.id and encerrado_em is null;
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

-- Defesa adicional: nem leitura operacional nem alterações via service_role podem aproveitar
-- um plano vencido enquanto o job estiver atrasado. A sincronização persiste separadamente.
create function security_internal.assinatura_vigente(p_user uuid) returns boolean
language sql volatile security invoker set search_path='' as $$
    select exists(select 1 from public.assinaturas a join public.ciclos_assinatura c on c.assinatura_id=a.id
       where a.user_id=p_user and a.encerrada_em is null and c.encerrado_em is null and c.inicio_ciclo<=clock_timestamp()
       and ((a.tipo_ciclo='calendario' and a.status='ativa')
         or (a.status='ativa' and c.fim_ciclo>clock_timestamp())
         or (a.status='tolerancia' and a.fim_tolerancia>clock_timestamp())))
$$;
create function security_internal.usuario_vigente() returns boolean
language plpgsql volatile security definer set search_path='' as $$
begin
    if auth.uid() is null or not coalesce(security_internal.sessao_mfa_valida(),false)
        or coalesce(security_internal.senha_inicial_pendente(),true) then return false; end if;
    return security_internal.assinatura_vigente(auth.uid());
end; $$;
create or replace function security_internal.exigir_adequacao(p_user_id uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare v_pendente boolean;
begin
    perform security_internal.exigir_usuario_franquia(p_user_id);
    if not security_internal.assinatura_vigente(p_user_id) then
        raise exception 'Assinatura vencida; sincronize a assinatura' using errcode='P0001';
    end if;
    select precisa_adequacao into v_pendente from security_internal.resumo_adequacao(p_user_id);
    if not found then raise exception 'Assinatura vigente não encontrada' using errcode='P0001'; end if;
    if v_pendente then raise exception 'Regularização de cadastros obrigatória' using errcode='P0001'; end if;
end; $$;
do $$
declare t text; predicado text;
begin
    foreach t in array array['movimentacoes','saldos_mensais','preferencias_usuario'] loop
        execute format('create policy exigir_vigencia_assinatura on public.%I as restrictive for all to authenticated using ((select security_internal.usuario_vigente())) with check ((select security_internal.usuario_vigente()))',t);
    end loop;
    foreach t in array array['categorias','formas_pagamento','fontes_pagamento'] loop
        predicado:=case when t='formas_pagamento' then '(ambiente = ''academico'' or (select security_internal.usuario_vigente()))' else '(select security_internal.usuario_vigente())' end;
        execute format('create policy exigir_vigencia_insert on public.%I as restrictive for insert to authenticated with check (%s)',t,predicado);
        execute format('create policy exigir_vigencia_update on public.%I as restrictive for update to authenticated using (%s) with check (%s)',t,predicado,predicado);
        execute format('create policy exigir_vigencia_delete on public.%I as restrictive for delete to authenticated using (%s)',t,predicado);
    end loop;
end; $$;

create function security_internal.sincronizar_assinatura() returns uuid
language plpgsql security definer set search_path='' as $$
begin
    if auth.uid() is null or not coalesce(security_internal.sessao_mfa_valida(),false)
        or coalesce(security_internal.senha_inicial_pendente(),true) then raise exception 'Sessão não autorizada' using errcode='42501'; end if;
    return security_internal.processar_vencimento(auth.uid());
end; $$;
create function public.sincronizar_assinatura() returns uuid
language sql security invoker set search_path='' as $$ select security_internal.sincronizar_assinatura() $$;

-- Job administrativo. Limite por execução para evitar transações ilimitadas.
create function public.processar_vencimentos(p_limite integer default 100) returns integer
language plpgsql security invoker set search_path='' as $$
declare u uuid; v_total integer:=0;
begin
    if p_limite is null or p_limite not between 1 and 1000 then raise exception 'Lote inválido' using errcode='22023'; end if;
    for u in select a.user_id from public.assinaturas a join public.ciclos_assinatura c on c.assinatura_id=a.id and c.encerrado_em is null
      where a.encerrada_em is null and a.tipo_ciclo='assinatura'
        and ((a.status='ativa' and c.fim_ciclo<=clock_timestamp()) or (a.status='tolerancia' and a.fim_tolerancia<=clock_timestamp()))
      order by coalesce(a.fim_tolerancia,c.fim_ciclo),a.user_id limit p_limite
    loop
        -- Não segura locks de linhas antes do lock de conta; evita inversão com consumo.
        if pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('assinaturas:'||u::text,0)) then
            perform security_internal.processar_vencimento(u);
            v_total:=v_total+1;
        end if;
    end loop;
    return v_total;
end; $$;

-- O próprio usuário pode agendar cancelamento/descida de plano ou revogar antes do vencimento.
-- Identidade exclusivamente da sessão. O agendamento não altera benefícios nem abre uma franquia.
create function security_internal.agendar_alteracao_assinatura(p_assinatura uuid,p_destino text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype;
    p public.planos%rowtype; v_codigo text; v_evento text; v_agora timestamptz;
begin
    if u is null or not coalesce(security_internal.sessao_mfa_valida(),false)
        or coalesce(security_internal.senha_inicial_pendente(),true) then raise exception 'Sessão não autorizada' using errcode='42501'; end if;
    a:=security_internal.bloquear_franquias(u); v_agora:=clock_timestamp();
    if a.id is null or a.id is distinct from p_assinatura or a.tipo_ciclo<>'assinatura' or a.status<>'ativa' then raise exception 'Assinatura paga ativa necessária' using errcode='P0001'; end if;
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
create function public.agendar_alteracao_assinatura(p_assinatura uuid,p_destino text) returns jsonb
language sql security invoker set search_path='' as $$ select security_internal.agendar_alteracao_assinatura(p_assinatura,p_destino) $$;

-- Preparação de cobrança para o futuro gateway. p_destino NULL indica a renovação (ou
-- downgrade agendado). Condições personalizadas apenas por backend autorizado, validadas abaixo.
create function public.preparar_cobranca_assinatura(p_user uuid,p_destino text default null,p_condicoes jsonb default null)
returns public.solicitacoes_assinatura
language plpgsql security invoker set search_path='' as $$
declare a public.assinaturas%rowtype; c public.ciclos_assinatura%rowtype; p public.planos%rowtype;
    n public.assinaturas%rowtype; s public.solicitacoes_assinatura%rowtype;
    v_codigo text; v_tipo text; v_agora timestamptz; v_validade timestamptz; v_credito integer:=0;
begin
    a:=security_internal.bloquear_franquias(p_user); v_agora:=clock_timestamp();
    if a.id is null then raise exception 'Assinatura não encontrada'; end if;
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

-- Somente confirmação já verificada pelo backend. Não recebe preço/limites do cliente.
-- Renovação/downgrade confirmado após vencimento e dentro da tolerância preserva a data original.
-- Um callback repetido devolve o mesmo resultado; pagamento reaproveitado ou proposta obsoleta falha.
create function public.confirmar_pagamento_assinatura(p_solicitacao uuid,p_referencia text,p_total_centavos integer)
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

-- Grants específicos, inclusive para funções internas. Nenhuma confirmação acessível ao cliente.
revoke all on function security_internal.proximo_vencimento(timestamptz,timestamptz),
    security_internal.reconciliar_gratuito(uuid,uuid),security_internal.reconciliar_reserva_gratuito(),
    security_internal.retornar_gratuito(uuid,uuid,uuid,timestamptz,timestamptz,boolean),security_internal.processar_vencimento(uuid),
    security_internal.assinatura_vigente(uuid),security_internal.usuario_vigente(),security_internal.sincronizar_assinatura(),
    security_internal.agendar_alteracao_assinatura(uuid,text),public.sincronizar_assinatura(),public.agendar_alteracao_assinatura(uuid,text),
    public.processar_vencimentos(integer),public.preparar_cobranca_assinatura(uuid,text,jsonb),public.confirmar_pagamento_assinatura(uuid,text,integer)
from public,anon,authenticated,service_role;
grant execute on function security_internal.proximo_vencimento(timestamptz,timestamptz),security_internal.reconciliar_gratuito(uuid,uuid),
    security_internal.retornar_gratuito(uuid,uuid,uuid,timestamptz,timestamptz,boolean),security_internal.processar_vencimento(uuid),
    security_internal.assinatura_vigente(uuid),
    public.processar_vencimentos(integer),public.preparar_cobranca_assinatura(uuid,text,jsonb),public.confirmar_pagamento_assinatura(uuid,text,integer)
to service_role;
grant execute on function security_internal.usuario_vigente(),security_internal.sincronizar_assinatura(),security_internal.agendar_alteracao_assinatura(uuid,text),
    public.sincronizar_assinatura(),public.agendar_alteracao_assinatura(uuid,text) to authenticated;
