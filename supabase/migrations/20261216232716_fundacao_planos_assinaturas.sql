-- Etapa 1: estrutura isolada de planos e assinaturas. Nenhuma regra nas tabelas operacionais.
-- NULL nos limites = ilimitado; o plano Personalizável exige condições negociadas.
create table public.planos (
    id uuid primary key default gen_random_uuid(),
    codigo text not null check (codigo in ('gratuito', 'plus', 'premium', 'personalizavel')),
    nome text not null check (length(btrim(nome)) > 0),
    versao integer not null default 1 check (versao > 0),
    vigente boolean not null default true,
    valor_centavos integer check (valor_centavos >= 0),
    limite_audios integer check (limite_audios >= 0),
    limite_movimentacoes integer check (limite_movimentacoes >= 0),
    limite_formas_adicionais integer check (limite_formas_adicionais >= 0),
    limite_fontes integer check (limite_fontes >= 0),
    limite_categorias integer check (limite_categorias >= 0),
    duracao_max_audio_segundos integer not null default 30 check (duracao_max_audio_segundos > 0),
    acesso_relatorios boolean,
    tipo_suporte text check (tipo_suporte in ('email', 'whatsapp', 'personalizado')),
    criado_em timestamptz not null default now(),
    unique (codigo, versao),
    check (codigo <> 'gratuito' or (valor_centavos is not null and valor_centavos = 0)),
    check (codigo = 'personalizavel' or (limite_audios is not null and acesso_relatorios is not null and tipo_suporte is not null))
);

-- Só uma versão comercial vigente de cada plano.
create unique index planos_codigo_vigente_uidx on public.planos (codigo) where vigente;

-- Catálogo inicial. Preços dos planos pagos ainda não foram definidos.
insert into public.planos (codigo, nome, valor_centavos, limite_audios, limite_movimentacoes,
    limite_formas_adicionais, limite_fontes, limite_categorias, acesso_relatorios, tipo_suporte)
values
    ('gratuito', 'Gratuito', 0, 15, 100, 1, 5, 10, false, 'email'),
    ('plus', 'Plus', null, 50, null, 5, 10, 25, true, 'email'),
    ('premium', 'Premium', null, 200, null, null, null, null, true, 'whatsapp'),
    ('personalizavel', 'Personalizável', null, null, null, null, null, null, null, null);

alter table public.planos enable row level security;
revoke all on public.planos from public, anon, authenticated;
grant select on public.planos to authenticated;
grant all on public.planos to service_role;

-- Condições contratadas são copiadas do catálogo; alterações comerciais não reescrevem contratos.
create table public.assinaturas (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    plano_id uuid not null references public.planos(id),
    status text not null check (status in ('ativa', 'tolerancia', 'encerrada')),
    origem text not null check (origem in ('gratuito', 'administrativa', 'gateway')),
    tipo_ciclo text not null check (tipo_ciclo in ('calendario', 'assinatura')),
    valor_contratado_centavos integer check (valor_contratado_centavos >= 0),
    limite_audios integer check (limite_audios >= 0),
    limite_movimentacoes integer check (limite_movimentacoes >= 0),
    limite_formas_adicionais integer check (limite_formas_adicionais >= 0),
    limite_fontes integer check (limite_fontes >= 0),
    limite_categorias integer check (limite_categorias >= 0),
    duracao_max_audio_segundos integer not null check (duracao_max_audio_segundos > 0),
    acesso_relatorios boolean not null,
    tipo_suporte text not null check (tipo_suporte in ('email', 'whatsapp', 'personalizado')),
    inicio_em timestamptz not null default now(),
    encerrada_em timestamptz,
    cancelamento_agendado_em timestamptz,
    inicio_tolerancia timestamptz,
    fim_tolerancia timestamptz,
    unique (id, user_id),
    check ((status = 'encerrada') = (encerrada_em is not null)),
    check (encerrada_em is null or encerrada_em >= inicio_em),
    check (cancelamento_agendado_em is null or cancelamento_agendado_em >= inicio_em),
    check ((inicio_tolerancia is null) = (fim_tolerancia is null)),
    check (fim_tolerancia is null or fim_tolerancia > inicio_tolerancia),
    check (status <> 'tolerancia' or inicio_tolerancia is not null),
    check (tipo_ciclo <> 'calendario' or (valor_contratado_centavos is not null and valor_contratado_centavos = 0))
);

create unique index assinaturas_usuario_aberta_uidx on public.assinaturas (user_id) where encerrada_em is null;
create index assinaturas_usuario_inicio_idx on public.assinaturas (user_id, inicio_em desc);
create index assinaturas_plano_idx on public.assinaturas (plano_id);

-- Cada período mantém seus próprios limites e contadores, inclusive após a renovação.
create table public.ciclos_assinatura (
    id uuid primary key default gen_random_uuid(),
    assinatura_id uuid not null,
    user_id uuid not null,
    inicio_ciclo timestamptz not null,
    fim_ciclo timestamptz not null,
    encerrado_em timestamptz,
    limite_audios integer check (limite_audios >= 0),
    audios_consumidos integer not null default 0 check (audios_consumidos >= 0),
    audios_reservados integer not null default 0 check (audios_reservados >= 0),
    limite_movimentacoes integer check (limite_movimentacoes >= 0),
    movimentacoes_consumidas integer not null default 0 check (movimentacoes_consumidas >= 0),
    criado_em timestamptz not null default now(),
    foreign key (assinatura_id, user_id) references public.assinaturas (id, user_id) on delete cascade,
    unique (id, user_id),
    unique (assinatura_id, inicio_ciclo),
    check (fim_ciclo > inicio_ciclo),
    check (encerrado_em is null or encerrado_em >= inicio_ciclo),
    check (limite_audios is null or audios_consumidos::bigint + audios_reservados <= limite_audios),
    check (limite_movimentacoes is null or movimentacoes_consumidas <= limite_movimentacoes)
);

create unique index ciclos_usuario_aberto_uidx on public.ciclos_assinatura (user_id) where encerrado_em is null;
create index ciclos_usuario_inicio_idx on public.ciclos_assinatura (user_id, inicio_ciclo desc);

-- Consumo independente da existência de uma movimentação (exclusão não devolve franquia).
create table public.historico_consumo (
    id uuid primary key default gen_random_uuid(),
    ciclo_id uuid not null,
    user_id uuid not null,
    recurso text not null check (recurso in ('audio', 'movimentacao')),
    origem text not null check (origem in ('manual', 'audio', 'texto', 'importacao')),
    tipo_evento text not null check (tipo_evento in ('reserva', 'consumo', 'liberacao_reserva')),
    quantidade integer not null check (quantidade > 0),
    identificador_operacao uuid not null,
    criado_em timestamptz not null default now(),
    foreign key (ciclo_id, user_id) references public.ciclos_assinatura (id, user_id) on delete cascade,
    unique (user_id, recurso, identificador_operacao, tipo_evento),
    check (recurso <> 'audio' or (origem = 'audio' and quantidade = 1)),
    check (recurso <> 'movimentacao' or tipo_evento = 'consumo')
);

create index historico_consumo_ciclo_idx on public.historico_consumo (ciclo_id, user_id);
create index historico_consumo_usuario_data_idx on public.historico_consumo (user_id, criado_em desc);

-- Histórico do contrato, distinto do histórico das finanças pessoais.
create table public.historico_assinaturas (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    assinatura_id uuid not null,
    assinatura_anterior_id uuid,
    tipo_evento text not null check (tipo_evento in ('provisionamento', 'atribuicao_administrativa', 'contratacao', 'upgrade', 'downgrade', 'renovacao', 'cancelamento_solicitado', 'cancelamento_revogado', 'cancelamento', 'inadimplencia', 'regularizacao')),
    origem text not null check (origem in ('sistema', 'administrador', 'gateway')),
    motivo text check (motivo is null or length(btrim(motivo)) between 1 and 500),
    criado_em timestamptz not null default now(),
    foreign key (assinatura_id, user_id) references public.assinaturas (id, user_id) on delete cascade,
    foreign key (assinatura_anterior_id, user_id) references public.assinaturas (id, user_id) on delete cascade,
    check (assinatura_anterior_id is null or assinatura_anterior_id <> assinatura_id)
);

create index historico_assinaturas_usuario_data_idx on public.historico_assinaturas (user_id, criado_em desc);
create index historico_assinaturas_assinatura_idx on public.historico_assinaturas (assinatura_id, user_id);
create index historico_assinaturas_anterior_idx on public.historico_assinaturas (assinatura_anterior_id, user_id);

-- Somente leitura pelo usuário, com isolamento por proprietário e as proteções existentes.
create policy ler_planos on public.planos for select to authenticated
using (vigente or exists (
    select 1 from public.assinaturas a where a.plano_id = planos.id and a.user_id = (select auth.uid())
));

do $$
declare
    tabela text;
begin
    foreach tabela in array array['planos', 'assinaturas', 'ciclos_assinatura', 'historico_consumo', 'historico_assinaturas'] loop
        if tabela <> 'planos' then
            execute format('alter table public.%I enable row level security', tabela);
            execute format('revoke all on public.%I from public, anon, authenticated', tabela);
            execute format('grant select on public.%I to authenticated', tabela);
            execute format('grant all on public.%I to service_role', tabela);
            execute format('create policy ler_proprios on public.%I for select to authenticated using ((select auth.uid()) = user_id)', tabela);
        end if;
        execute format('create policy exigir_mfa_aal2 on public.%I as restrictive for select to authenticated using ((select auth.jwt()->>''aal'') = ''aal2'')', tabela);
        execute format('create policy exigir_sessao_mfa_valida on public.%I as restrictive for select to authenticated using ((select security_internal.sessao_mfa_valida()))', tabela);
        execute format('create policy exigir_troca_senha_inicial on public.%I as restrictive for select to authenticated using (not (select security_internal.senha_inicial_pendente()))', tabela);
    end loop;
end;
$$;

-- Função administrativa interna, fora da API. Serve para atribuições de teste nesta etapa.
-- Não constitui o fluxo comercial de upgrade/downgrade nem confirma pagamentos.
create function security_internal.atribuir_plano_administrativo(
    p_user_id uuid, p_codigo text, p_motivo text,
    p_condicoes jsonb default null, p_provisionamento boolean default false
) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
    v_plano public.planos%rowtype;
    v_anterior public.assinaturas%rowtype;
    v_assinatura uuid;
    v_agora timestamptz;
    v_inicio timestamptz;
    v_fim timestamptz;
    v_calendario boolean;
    v_valor integer;
    v_audios integer;
    v_movimentacoes integer;
    v_formas integer;
    v_fontes integer;
    v_categorias integer;
    v_relatorios boolean;
    v_suporte text;
begin
    if p_user_id is null or p_motivo is null or length(btrim(p_motivo)) not between 1 and 500 then
        raise exception 'Usuário e motivo são obrigatórios';
    end if;
    if p_provisionamento and (p_codigo <> 'gratuito' or p_condicoes is not null) then
        raise exception 'Provisionamento só permite o plano Gratuito';
    end if;

    -- Serializa atribuições concorrentes da mesma conta, sem bloquear as tabelas operacionais.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assinaturas:' || p_user_id::text, 0));
    v_agora := clock_timestamp();
    select * into v_anterior from public.assinaturas where user_id = p_user_id and encerrada_em is null;
    if p_provisionamento then
        if found then return v_anterior.id; end if;
        if exists (select 1 from public.assinaturas where user_id = p_user_id) then
            raise exception 'Usuário já possui histórico de assinatura';
        end if;
    end if;

    select * into strict v_plano from public.planos where codigo = p_codigo and vigente;
    v_calendario := v_plano.codigo = 'gratuito';
    if p_codigo = 'personalizavel' then
        -- NULL deve ser informado explicitamente para recursos negociados como ilimitados.
        if p_condicoes is null or jsonb_typeof(p_condicoes) <> 'object' or not (p_condicoes ?& array[
            'valor_centavos', 'limite_audios', 'limite_movimentacoes', 'limite_formas_adicionais',
            'limite_fontes', 'limite_categorias', 'acesso_relatorios', 'tipo_suporte']) then
            raise exception 'Informe todas as condições negociadas do Personalizável';
        end if;
        v_valor := (p_condicoes->>'valor_centavos')::integer;
        v_audios := (p_condicoes->>'limite_audios')::integer;
        v_movimentacoes := (p_condicoes->>'limite_movimentacoes')::integer;
        v_formas := (p_condicoes->>'limite_formas_adicionais')::integer;
        v_fontes := (p_condicoes->>'limite_fontes')::integer;
        v_categorias := (p_condicoes->>'limite_categorias')::integer;
        v_relatorios := (p_condicoes->>'acesso_relatorios')::boolean;
        v_suporte := p_condicoes->>'tipo_suporte';
        if v_valor is null or v_relatorios is null or v_suporte is null then
            raise exception 'Preço, relatórios e suporte são obrigatórios para o Personalizável';
        end if;
    else
        if p_condicoes is not null then raise exception 'Condições individuais são exclusivas do Personalizável'; end if;
        v_valor := v_plano.valor_centavos;
        v_audios := v_plano.limite_audios;
        v_movimentacoes := v_plano.limite_movimentacoes;
        v_formas := v_plano.limite_formas_adicionais;
        v_fontes := v_plano.limite_fontes;
        v_categorias := v_plano.limite_categorias;
        v_relatorios := v_plano.acesso_relatorios;
        v_suporte := v_plano.tipo_suporte;
    end if;

    if v_anterior.id is not null then
        -- Reatribuir o mesmo contrato padrão não reinicia a franquia.
        if v_anterior.plano_id = v_plano.id and p_codigo <> 'personalizavel' then return v_anterior.id; end if;
        update public.ciclos_assinatura set encerrado_em = v_agora
        where assinatura_id = v_anterior.id and encerrado_em is null;
        update public.assinaturas set status = 'encerrada', encerrada_em = v_agora where id = v_anterior.id;
    end if;

    insert into public.assinaturas (user_id, plano_id, status, origem, tipo_ciclo,
        valor_contratado_centavos, limite_audios, limite_movimentacoes, limite_formas_adicionais,
        limite_fontes, limite_categorias, duracao_max_audio_segundos, acesso_relatorios, tipo_suporte, inicio_em)
    values (p_user_id, v_plano.id, 'ativa', case when p_provisionamento then 'gratuito' else 'administrativa' end,
        case when v_calendario then 'calendario' else 'assinatura' end, v_valor, v_audios, v_movimentacoes,
        v_formas, v_fontes, v_categorias, v_plano.duracao_max_audio_segundos, v_relatorios, v_suporte, v_agora)
    returning id into v_assinatura;

    -- Mês calendário de Brasília para o Gratuito; ciclo mensal a partir da atribuição para pagos.
    if v_calendario then
        v_inicio := date_trunc('month', v_agora at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
        v_fim := (date_trunc('month', v_agora at time zone 'America/Sao_Paulo') + interval '1 month') at time zone 'America/Sao_Paulo';
    else
        v_inicio := v_agora;
        v_fim := ((v_agora at time zone 'America/Sao_Paulo') + interval '1 month') at time zone 'America/Sao_Paulo';
    end if;
    insert into public.ciclos_assinatura (assinatura_id, user_id, inicio_ciclo, fim_ciclo, limite_audios, limite_movimentacoes)
    values (v_assinatura, p_user_id, v_inicio, v_fim, v_audios, v_movimentacoes);
    insert into public.historico_assinaturas (user_id, assinatura_id, assinatura_anterior_id, tipo_evento, origem, motivo)
    values (p_user_id, v_assinatura, v_anterior.id,
        case when p_provisionamento then 'provisionamento' else 'atribuicao_administrativa' end,
        case when p_provisionamento then 'sistema' else 'administrador' end, p_motivo);
    return v_assinatura;
end;
$$;

-- Não expor a atribuição de plano nem mesmo como RPC autenticada. SQL Editor/owner somente.
revoke all on function security_internal.atribuir_plano_administrativo(uuid, text, text, jsonb, boolean) from public, anon, authenticated, service_role;

-- Gatilho protegido: é executado somente na criação de uma conta pelo Supabase Auth.
create function security_internal.provisionar_plano_gratuito() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
    perform security_internal.atribuir_plano_administrativo(new.id, 'gratuito', 'Cadastro inicial', null, true);
    return new;
end;
$$;
revoke all on function security_internal.provisionar_plano_gratuito() from public, anon, authenticated, service_role;

-- Só é instalado quando esta migração for aplicada a um ambiente. Não altera os gatilhos existentes.
create trigger controle_provisionar_plano_gratuito
    after insert on auth.users for each row
    execute function security_internal.provisionar_plano_gratuito();

-- Contas pré-existentes recebem o Gratuito sem ler nem alterar movimentações antigas.
-- A contagem real de consumo e a migração de excedentes serão tratadas em etapas posteriores.
do $$
declare
    usuario uuid;
begin
    for usuario in select id from auth.users order by id loop
        perform security_internal.atribuir_plano_administrativo(usuario, 'gratuito', 'Migração inicial', null, true);
    end loop;
end;
$$;
