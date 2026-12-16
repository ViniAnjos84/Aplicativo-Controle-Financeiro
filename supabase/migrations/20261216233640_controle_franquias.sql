-- Etapa 2: limites no banco. Aplicar somente depois da fundação de assinaturas.
-- A versão acadêmica, a interface, o gateway e a IA não são alterados.

-- A revisão é atualizada sob o mesmo lock usado nas atribuições administrativas.
-- Além de serializar READ COMMITTED, provoca conflito de escrita em snapshots antigos.
alter table public.assinaturas add column revisao_franquias bigint not null default 0
    check (revisao_franquias >= 0);

create function security_internal.normalizar_cadastro(p_nome text) returns text
language sql immutable strict security invoker set search_path = ''
as $$ select lower(regexp_replace(regexp_replace(normalize(p_nome, NFD), U&'[\0300-\036F]', '', 'g'), '^\s+|\s+$', '', 'g')) $$;
revoke all on function security_internal.normalizar_cadastro(text) from public, anon;
grant execute on function security_internal.normalizar_cadastro(text) to authenticated, service_role;

create table public.categorias (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    nome text not null check (length(btrim(nome)) between 1 and 100),
    chave text generated always as (security_internal.normalizar_cadastro(nome)) stored,
    ativo boolean not null default true,
    criado_em timestamptz not null default now(),
    unique (user_id, chave),
    check (chave <> '')
);

-- Preserva todas as movimentações antigas; consolida somente a lista de categorias.
-- Categorias históricas com nome fora do limite de 100 caracteres ficam no histórico;
-- a alteração do vínculo exigirá um nome válido. Não alterar valores históricos.
insert into public.categorias (user_id, nome)
select distinct on (user_id, security_internal.normalizar_cadastro(categoria)) user_id, btrim(categoria)
from public.movimentacoes
where user_id is not null and length(btrim(categoria)) between 1 and 100
  and security_internal.normalizar_cadastro(categoria) not in ('','nao informada','nao informado','sem categoria')
order by user_id, security_internal.normalizar_cadastro(categoria), id desc;

alter table public.categorias enable row level security;
revoke all on public.categorias from public, anon, authenticated;
grant select, delete on public.categorias to authenticated;
grant insert (user_id,nome), update (nome) on public.categorias to authenticated;
grant all on public.categorias to service_role;
create policy gerenciar_proprias on public.categorias for all to authenticated
using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy exigir_mfa_aal2 on public.categorias as restrictive for all to authenticated
using ((select auth.jwt()->>'aal')='aal2') with check ((select auth.jwt()->>'aal')='aal2');
create policy exigir_sessao_mfa_valida on public.categorias as restrictive for all to authenticated
using ((select security_internal.sessao_mfa_valida())) with check ((select security_internal.sessao_mfa_valida()));
create policy exigir_troca_senha_inicial on public.categorias as restrictive for all to authenticated
using (not (select security_internal.senha_inicial_pendente())) with check (not (select security_internal.senha_inicial_pendente()));

-- Deixa o futuro bloqueio/regularização preparado, sem permitir alternância livre pelo cliente.
alter table public.formas_pagamento add column ativo boolean not null default true;
alter table public.fontes_pagamento add column ativo boolean not null default true;
revoke insert, update on public.formas_pagamento, public.fontes_pagamento from public, anon, authenticated;
grant insert (user_id,ambiente,nome), update (nome) on public.formas_pagamento to authenticated;
grant insert (user_id,nome), update (nome) on public.fontes_pagamento to authenticated;
grant usage on schema security_internal to service_role;

-- Chave durável de idempotência. O histórico não depende da existência da movimentação.
alter table public.movimentacoes add column identificador_operacao uuid not null default gen_random_uuid();
alter table public.movimentacoes add column origem_registro text not null default 'historico'
    check (origem_registro in ('historico','manual','audio','texto','importacao'));
alter table public.movimentacoes alter column origem_registro set default 'manual';
create unique index movimentacoes_usuario_operacao_uidx on public.movimentacoes (user_id, identificador_operacao);
revoke insert, update on public.movimentacoes from public, anon, authenticated;
grant insert (user_id,tipo_movimentacao,descricao,valor,categoria,forma_pagamento,fonte_pagamento,data,identificador_operacao)
    on public.movimentacoes to authenticated;
grant update (tipo_movimentacao,descricao,valor,categoria,forma_pagamento,fonte_pagamento,data)
    on public.movimentacoes to authenticated;

-- Metadados mínimos, sem armazenar os áudios/transcrições. Resultado final é informado pelo backend.
alter table public.historico_consumo add column duracao_audio_ms integer check (duracao_audio_ms > 0);
alter table public.historico_consumo add column resultado_audio text
    check (resultado_audio in ('interpretado','parcial','nao_financeiro','falha_tecnica'));
create unique index historico_consumo_audio_final_uidx on public.historico_consumo(user_id,identificador_operacao)
    where recurso='audio' and tipo_evento in ('consumo','liberacao_reserva');

-- Funções comuns internas. Operações privilegiadas de gatilho verificam o proprietário quando
-- originadas pelo papel autenticado; as RLS existentes continuam sendo a primeira barreira.
create function security_internal.exigir_usuario_franquia(p_user_id uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
    if p_user_id is null then raise exception 'Usuário obrigatório' using errcode='42501'; end if;
    if current_setting('role', true) = 'authenticated' then
        if auth.uid() is distinct from p_user_id or not security_internal.sessao_mfa_valida()
            or security_internal.senha_inicial_pendente() then
            raise exception 'Sessão não autorizada' using errcode='42501';
        end if;
    end if;
end; $$;

create function security_internal.bloquear_franquias(p_user_id uuid) returns public.assinaturas
language plpgsql security invoker set search_path = '' as $$
declare v_assinatura public.assinaturas%rowtype;
begin
    perform security_internal.exigir_usuario_franquia(p_user_id);
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('assinaturas:' || p_user_id::text, 0));
    update public.assinaturas set revisao_franquias = revisao_franquias + 1
    where user_id=p_user_id and encerrada_em is null returning * into v_assinatura;
    return v_assinatura;
end; $$;

-- Gratuito abre o mês atual sob demanda, sem acumular. Pago somente com ciclo já confirmado.
-- O ciclo anterior é mantido inclusive para concluir reservas de áudio iniciadas antes do fim.
create function security_internal.ciclo_para_consumo(p_user_id uuid) returns public.ciclos_assinatura
language plpgsql security invoker set search_path = '' as $$
declare
    v_assinatura public.assinaturas%rowtype;
    v_ciclo public.ciclos_assinatura%rowtype;
    v_agora timestamptz;
    v_inicio timestamptz;
    v_fim timestamptz;
begin
    v_assinatura := security_internal.bloquear_franquias(p_user_id);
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

create function security_internal.forma_padrao(p_nome text) returns boolean
language sql immutable security invoker set search_path = '' as $$
    select coalesce(security_internal.normalizar_cadastro(p_nome) in ('pix','dinheiro','debito','credito'),false)
$$;

-- Contadores simultâneos não são renovados: contam somente os cadastros ativos.
create function security_internal.validar_limite_cadastro(p_user_id uuid, p_recurso text) returns void
language plpgsql security invoker set search_path = '' as $$
declare v_assinatura public.assinaturas%rowtype; v_limite integer; v_total bigint;
begin
    perform security_internal.ciclo_para_consumo(p_user_id);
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
end; $$;

-- Triggers AFTER: só cobram operações efetivamente realizadas, inclusive INSERT ... ON CONFLICT.
-- Desativação e exclusão liberam vagas; não se altera livremente pelo frontend.
create function security_internal.fiscalizar_cadastro() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_chave text; v_aumenta boolean; v_alterou_nome boolean; v_duplicado boolean := false;
begin
    -- Formas acadêmicas nunca participam de assinaturas comerciais.
    if tg_table_name='formas_pagamento' then
        if tg_op='UPDATE' and new.ambiente is distinct from old.ambiente then raise exception 'Ambiente imutável' using errcode='42501'; end if;
        if (case when tg_op='DELETE' then old.ambiente else new.ambiente end) = 'academico' then return null; end if;
    end if;
    v_user := case when tg_op='DELETE' then old.user_id else new.user_id end;
    -- Exclusão de conta Auth já removerá seus dados; não tentar alterar o contrato em cascata.
    if tg_op='DELETE' and not exists(select 1 from auth.users where id=v_user) then return null; end if;
    if tg_op='UPDATE' and (new.user_id is distinct from old.user_id or new.id is distinct from old.id) then
        raise exception 'Identificação do cadastro imutável' using errcode='42501';
    end if;
    perform security_internal.bloquear_franquias(v_user);

    if tg_op <> 'DELETE' then
        v_chave := security_internal.normalizar_cadastro(new.nome);
        if v_chave='' then raise exception 'Informe um nome válido' using errcode='22023'; end if;
        v_alterou_nome := tg_op='INSERT' or new.nome is distinct from old.nome;
        if v_alterou_nome and v_chave in ('nao informada','nao informado','sem categoria','sem fonte informada') then
            raise exception 'Nome reservado para informações faltantes' using errcode='22023';
        end if;
        if tg_op='UPDATE' and not old.ativo and v_alterou_nome then raise exception 'Cadastro bloqueado não pode ser renomeado' using errcode='P0001'; end if;
        v_aumenta := new.ativo and (tg_op='INSERT' or not old.ativo);
        if tg_table_name='formas_pagamento' then
            if v_alterou_nome and security_internal.forma_padrao(new.nome) then raise exception 'Forma de pagamento padrão já existe' using errcode='23505'; end if;
            if tg_op='UPDATE' and new.ativo and security_internal.forma_padrao(old.nome) and not security_internal.forma_padrao(new.nome) then v_aumenta:=true; end if;
            if v_alterou_nome then
                select exists(select 1 from public.formas_pagamento where user_id=v_user and ambiente='principal' and id<>new.id and security_internal.normalizar_cadastro(nome)=v_chave) into v_duplicado;
            end if;
        elsif tg_table_name='fontes_pagamento' and v_alterou_nome then
            select exists(select 1 from public.fontes_pagamento where user_id=v_user and id<>new.id and security_internal.normalizar_cadastro(nome)=v_chave) into v_duplicado;
        end if;
        if v_duplicado then raise exception 'Este cadastro já existe' using errcode='23505'; end if;
        if v_aumenta then perform security_internal.validar_limite_cadastro(v_user,tg_table_name); end if;
    end if;

    -- Remove somente o vínculo de classificações excluídas; mantém valor, data e tipo financeiro.
    -- Fontes continuam usando seu gatilho existente, com normalização alinhada ao catálogo.
    if tg_table_name='categorias' then
        if tg_op='DELETE' then
            update public.movimentacoes set categoria='' where user_id=v_user and security_internal.normalizar_cadastro(categoria)=old.chave;
        elsif tg_op='UPDATE' and new.nome is distinct from old.nome then
            update public.movimentacoes set categoria=new.nome where user_id=v_user and security_internal.normalizar_cadastro(categoria)=old.chave;
        end if;
    elsif tg_table_name='formas_pagamento' then
        if tg_op='DELETE' and not security_internal.forma_padrao(old.nome) then
            if not exists(select 1 from public.formas_pagamento where user_id=v_user and ambiente='principal' and security_internal.normalizar_cadastro(nome)=security_internal.normalizar_cadastro(old.nome)) then
                update public.movimentacoes set forma_pagamento=null where user_id=v_user and security_internal.normalizar_cadastro(forma_pagamento)=security_internal.normalizar_cadastro(old.nome);
            end if;
        elsif tg_op='UPDATE' and new.nome is distinct from old.nome and not security_internal.forma_padrao(old.nome) then
            if not exists(select 1 from public.formas_pagamento where user_id=v_user and ambiente='principal' and id<>new.id and security_internal.normalizar_cadastro(nome)=security_internal.normalizar_cadastro(old.nome)) then
                update public.movimentacoes set forma_pagamento=new.nome where user_id=v_user and security_internal.normalizar_cadastro(forma_pagamento)=security_internal.normalizar_cadastro(old.nome);
            end if;
        end if;
    end if;
    return null;
end; $$;

-- Mantém o gatilho preexistente de fontes, incluindo variações de acentos/espaços na sincronização.
create or replace function public.sincronizar_fonte_movimentacoes() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
    if tg_op='UPDATE' and new.nome is distinct from old.nome then
        update public.movimentacoes set fonte_pagamento=new.nome where user_id=old.user_id
            and security_internal.normalizar_cadastro(fonte_pagamento)=security_internal.normalizar_cadastro(old.nome);
    elsif tg_op='DELETE' then
        if not exists(select 1 from public.fontes_pagamento where user_id=old.user_id and security_internal.normalizar_cadastro(nome)=security_internal.normalizar_cadastro(old.nome)) then
            update public.movimentacoes set fonte_pagamento=null where user_id=old.user_id
                and security_internal.normalizar_cadastro(fonte_pagamento)=security_internal.normalizar_cadastro(old.nome);
        end if;
    end if;
    return coalesce(new,old);
end; $$;
revoke all on function public.sincronizar_fonte_movimentacoes() from public, anon, authenticated, service_role;

create trigger controle_franquia_categorias after insert or update or delete on public.categorias for each row execute function security_internal.fiscalizar_cadastro();
create trigger controle_franquia_formas after insert or update or delete on public.formas_pagamento for each row execute function security_internal.fiscalizar_cadastro();
create trigger controle_franquia_fontes after insert or update or delete on public.fontes_pagamento for each row execute function security_internal.fiscalizar_cadastro();

-- Criação manual de categoria através do formulário atual; um nome novo cria um cadastro.
-- Movimentação e categoria são confirmadas ou revertidas na mesma transação.
create function security_internal.fiscalizar_movimentacao() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ciclo public.ciclos_assinatura%rowtype; v_chave text; v_categoria public.categorias%rowtype;
begin
    if tg_op='UPDATE' then
        if new.id is distinct from old.id or new.user_id is distinct from old.user_id or
            new.identificador_operacao is distinct from old.identificador_operacao or new.origem_registro is distinct from old.origem_registro or
            new.created_at is distinct from old.created_at then raise exception 'Identificação da movimentação imutável' using errcode='42501'; end if;
        -- Edições simples e limpeza de vínculos não consomem franquia.
        if new.categoria is not distinct from old.categoria and new.forma_pagamento is not distinct from old.forma_pagamento and new.fonte_pagamento is not distinct from old.fonte_pagamento then return null; end if;
    end if;
    perform security_internal.bloquear_franquias(new.user_id);
    if tg_op='INSERT' then
        v_ciclo := security_internal.ciclo_para_consumo(new.user_id);
        if exists(select 1 from public.historico_consumo where user_id=new.user_id and recurso='movimentacao' and identificador_operacao=new.identificador_operacao and tipo_evento='consumo') then
            raise exception 'Movimentação desta operação já foi registrada' using errcode='23505';
        end if;
        if v_ciclo.limite_movimentacoes is not null and v_ciclo.movimentacoes_consumidas >= v_ciclo.limite_movimentacoes then
            raise exception 'Limite de movimentações atingido' using errcode='P0001';
        end if;
    end if;
    if (tg_op='INSERT' or new.categoria is distinct from old.categoria) and coalesce(security_internal.normalizar_cadastro(new.categoria),'')<>'' then
        v_chave := security_internal.normalizar_cadastro(new.categoria);
        select * into v_categoria from public.categorias where user_id=new.user_id and chave=v_chave;
        if not found then
            insert into public.categorias(user_id,nome) values(new.user_id,btrim(new.categoria));
        elsif not v_categoria.ativo then
            raise exception 'Categoria bloqueada para novos registros' using errcode='P0001';
        end if;
    end if;
    if (tg_op='INSERT' or new.forma_pagamento is distinct from old.forma_pagamento)
        and coalesce(security_internal.normalizar_cadastro(new.forma_pagamento),'')<>'' and not security_internal.forma_padrao(new.forma_pagamento) then
        if not exists(select 1 from public.formas_pagamento where user_id=new.user_id and ambiente='principal' and ativo and security_internal.normalizar_cadastro(nome)=security_internal.normalizar_cadastro(new.forma_pagamento)) then
            raise exception 'Forma de pagamento não cadastrada ou bloqueada' using errcode='P0001';
        end if;
    end if;
    if (tg_op='INSERT' or new.fonte_pagamento is distinct from old.fonte_pagamento)
        and coalesce(security_internal.normalizar_cadastro(new.fonte_pagamento),'')<>'' then
        if not exists(select 1 from public.fontes_pagamento where user_id=new.user_id and ativo and security_internal.normalizar_cadastro(nome)=security_internal.normalizar_cadastro(new.fonte_pagamento)) then
            raise exception 'Fonte de pagamento não cadastrada ou bloqueada' using errcode='P0001';
        end if;
    end if;
    if tg_op='INSERT' then
        update public.ciclos_assinatura set movimentacoes_consumidas=movimentacoes_consumidas+1 where id=v_ciclo.id;
        insert into public.historico_consumo(ciclo_id,user_id,recurso,origem,tipo_evento,quantidade,identificador_operacao)
        values(v_ciclo.id,new.user_id,'movimentacao',new.origem_registro,'consumo',1,new.identificador_operacao);
    end if;
    return null;
end; $$;
create trigger controle_franquia_movimentacoes after insert or update on public.movimentacoes for each row execute function security_internal.fiscalizar_movimentacao();

-- API de áudio exclusiva para service_role; a Edge Function validará a duração real do arquivo.
-- A reserva garante o saldo antes da chamada paga. IDs repetidos não autorizam novo processamento.
create function public.reservar_audio(p_user_id uuid, p_operacao uuid, p_duracao_ms integer) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_assinatura public.assinaturas%rowtype; v_ciclo public.ciclos_assinatura%rowtype; v_reserva public.historico_consumo%rowtype; v_final text;
begin
    if p_operacao is null or p_duracao_ms is null or p_duracao_ms<=0 then raise exception 'Operação e duração válidas são obrigatórias' using errcode='22023'; end if;
    v_assinatura := security_internal.bloquear_franquias(p_user_id);
    select * into v_reserva from public.historico_consumo where user_id=p_user_id and recurso='audio' and identificador_operacao=p_operacao and tipo_evento='reserva';
    if found then
        if v_reserva.duracao_audio_ms is distinct from p_duracao_ms then raise exception 'Identificador de áudio já utilizado com outra duração' using errcode='22023'; end if;
        select tipo_evento into v_final from public.historico_consumo where user_id=p_user_id and recurso='audio' and identificador_operacao=p_operacao and tipo_evento in ('consumo','liberacao_reserva');
        return jsonb_build_object('nova_reserva',false,'estado',case v_final when 'consumo' then 'consumido' when 'liberacao_reserva' then 'liberado' else 'reservado' end,'ciclo_id',v_reserva.ciclo_id);
    end if;
    v_ciclo := security_internal.ciclo_para_consumo(p_user_id);
    if p_duracao_ms::bigint > v_assinatura.duracao_max_audio_segundos::bigint*1000 then raise exception 'Duração máxima de áudio excedida' using errcode='P0001'; end if;
    if v_ciclo.limite_audios is not null and v_ciclo.audios_consumidos::bigint+v_ciclo.audios_reservados>=v_ciclo.limite_audios then raise exception 'Limite de áudios atingido' using errcode='P0001'; end if;
    update public.ciclos_assinatura set audios_reservados=audios_reservados+1 where id=v_ciclo.id;
    insert into public.historico_consumo(ciclo_id,user_id,recurso,origem,tipo_evento,quantidade,identificador_operacao,duracao_audio_ms)
    values(v_ciclo.id,p_user_id,'audio','audio','reserva',1,p_operacao,p_duracao_ms);
    return jsonb_build_object('nova_reserva',true,'estado','reservado','ciclo_id',v_ciclo.id);
end; $$;

create function public.finalizar_audio(p_user_id uuid, p_operacao uuid, p_resultado text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_reserva public.historico_consumo%rowtype; v_final public.historico_consumo%rowtype; v_evento text; v_estado text;
begin
    if p_operacao is null or p_resultado is null or p_resultado not in ('interpretado','parcial','nao_financeiro','falha_tecnica') then raise exception 'Resultado de áudio inválido' using errcode='22023'; end if;
    perform security_internal.bloquear_franquias(p_user_id);
    select * into v_reserva from public.historico_consumo where user_id=p_user_id and recurso='audio' and identificador_operacao=p_operacao and tipo_evento='reserva';
    if not found then raise exception 'Reserva de áudio não encontrada' using errcode='P0001'; end if;
    select * into v_final from public.historico_consumo where user_id=p_user_id and recurso='audio' and identificador_operacao=p_operacao and tipo_evento in ('consumo','liberacao_reserva');
    v_evento := case when p_resultado='falha_tecnica' then 'liberacao_reserva' else 'consumo' end;
    v_estado := case when v_evento='consumo' then 'consumido' else 'liberado' end;
    if found then
        if v_final.tipo_evento<>v_evento or v_final.resultado_audio is distinct from p_resultado then raise exception 'Áudio já finalizado com outro resultado' using errcode='P0001'; end if;
        return jsonb_build_object('nova_finalizacao',false,'estado',v_estado,'ciclo_id',v_reserva.ciclo_id);
    end if;
    -- Finaliza sempre no ciclo reservado, ainda que um upgrade/renovação já tenha ocorrido.
    update public.ciclos_assinatura set audios_reservados=audios_reservados-1,
        audios_consumidos=audios_consumidos+case when v_evento='consumo' then 1 else 0 end
    where id=v_reserva.ciclo_id and user_id=p_user_id and audios_reservados>0;
    if not found then raise exception 'Saldo reservado inconsistente' using errcode='P0001'; end if;
    insert into public.historico_consumo(ciclo_id,user_id,recurso,origem,tipo_evento,quantidade,identificador_operacao,resultado_audio)
    values(v_reserva.ciclo_id,p_user_id,'audio','audio',v_evento,1,p_operacao,p_resultado);
    return jsonb_build_object('nova_finalizacao',true,'estado',v_estado,'ciclo_id',v_reserva.ciclo_id);
end; $$;

-- RPC de leitura para o frontend: aplica RLS, não modifica contadores e não aceita outro usuário.
create function public.consultar_franquias() returns jsonb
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
        'duracao_max_audio_segundos',v_ass.duracao_max_audio_segundos,'acesso_relatorios',v_ass.acesso_relatorios and v_valido,
        'audios',jsonb_build_object('limite',v_limite_audio,'consumidos',v_audios,'reservados',v_reservas,'disponiveis',v_limite_audio-v_audios-v_reservas),
        'movimentacoes',jsonb_build_object('limite',v_limite_mov,'consumidas',v_mov,'disponiveis',v_limite_mov-v_mov),
        'categorias',jsonb_build_object('limite',v_ass.limite_categorias,'ativas',v_cat),
        'formas_adicionais',jsonb_build_object('limite',v_ass.limite_formas_adicionais,'ativas',v_formas),
        'fontes',jsonb_build_object('limite',v_ass.limite_fontes,'ativas',v_fontes));
end; $$;

-- Revogar EXECUTE implícito, inclusive de todas as funções SECURITY DEFINER dos triggers.
revoke all on function security_internal.exigir_usuario_franquia(uuid), security_internal.bloquear_franquias(uuid),
    security_internal.ciclo_para_consumo(uuid), security_internal.validar_limite_cadastro(uuid,text),
    security_internal.fiscalizar_cadastro(), security_internal.fiscalizar_movimentacao(), security_internal.forma_padrao(text)
from public, anon, authenticated, service_role;
grant execute on function security_internal.exigir_usuario_franquia(uuid),security_internal.bloquear_franquias(uuid),security_internal.ciclo_para_consumo(uuid) to service_role;
grant execute on function security_internal.forma_padrao(text) to authenticated, service_role;
revoke all on function public.reservar_audio(uuid,uuid,integer),public.finalizar_audio(uuid,uuid,text),public.consultar_franquias() from public, anon, authenticated, service_role;
grant execute on function public.reservar_audio(uuid,uuid,integer),public.finalizar_audio(uuid,uuid,text) to service_role;
grant execute on function public.consultar_franquias() to authenticated;
