-- Exclusivo do projeto de homologação. Utiliza uma transação revertida ao final.
-- Simula os claims no PostgreSQL: não testa emissão real de tokens ou MFA pelo GoTrue.
begin;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
    fator uuid:=gen_random_uuid(); sessao uuid:=gen_random_uuid();
begin
    perform set_config('homologacao.usuario_a',a::text,true);
    perform set_config('homologacao.usuario_b',b::text,true);
    perform set_config('homologacao.sessao_a',sessao::text,true);
    insert into auth.users(id,email,encrypted_password,raw_app_meta_data)
    values(a,'sanidade-a-'||a::text||'@example.invalid','valor-ficticio-nao-autenticavel','{}'),
          (b,'sanidade-b-'||b::text||'@example.invalid','valor-ficticio-nao-autenticavel','{}');
    if (select count(*) from public.assinaturas s join public.planos p on p.id=s.plano_id
        where s.user_id in(a,b) and s.encerrada_em is null and p.codigo='gratuito')<>2 then
        raise exception 'Provisionamento do Gratuito falhou';
    end if;
    if (select raw_app_meta_data->>'must_change_password' from auth.users where id=a)<>'true' then
        raise exception 'Senha inicial não foi marcada';
    end if;
    insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at)
    values(fator,a,'totp','verified',now(),now());
    insert into auth.sessions(id,user_id,factor_id,aal,created_at,updated_at)
    values(sessao,a,fator,'aal2',now(),now());
end; $$;
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('homologacao.usuario_a'),'role','authenticated','aal','aal2','session_id',current_setting('homologacao.sessao_a'))::text,true);
do $$ begin
    if exists(select 1 from public.assinaturas) then raise exception 'AAL2 com senha pendente pôde ler assinatura'; end if;
    if public.consultar_franquias() is not null then raise exception 'Franquia exposta com senha pendente'; end if;
    begin
        perform public.sincronizar_assinatura();
        raise exception 'Sincronização indevida com senha pendente';
    exception when insufficient_privilege then null; end;
end; $$;
reset role;
-- A mudança abaixo é fictícia e nunca é enviada ao Auth nem persistida.
update auth.users set encrypted_password='outro-valor-ficticio-nao-autenticavel'
where id in(current_setting('homologacao.usuario_a')::uuid,current_setting('homologacao.usuario_b')::uuid);
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('homologacao.usuario_a'),'role','authenticated','aal','aal1','session_id',current_setting('homologacao.sessao_a'))::text,true);
do $$ begin
    if exists(select 1 from public.assinaturas) then raise exception 'AAL1 pôde ler assinatura'; end if;
    begin
        perform public.sincronizar_assinatura();
        raise exception 'Sincronização indevida sem AAL2';
    exception when insufficient_privilege then null; end;
end; $$;
select set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('homologacao.usuario_a'),'role','authenticated','aal','aal2','session_id',current_setting('homologacao.sessao_a'))::text,true);
do $$
declare a uuid:=current_setting('homologacao.usuario_a')::uuid;
    b uuid:=current_setting('homologacao.usuario_b')::uuid; v jsonb; mov bigint;
begin
    if (select count(*) from public.assinaturas)<>1 or exists(select 1 from public.assinaturas where user_id=b) then
        raise exception 'RLS de assinaturas falhou';
    end if;
    if (select count(*) from public.planos)<>4 then raise exception 'Catálogo indisponível'; end if;
    perform public.sincronizar_assinatura();
    v:=public.consultar_franquias();
    if v->>'acesso_operacional'<>'true' or (v->'audios'->>'limite')::int<>15 or (v->'movimentacoes'->>'limite')::int<>100 then raise exception 'Franquia Gratuito incorreta'; end if;
    if (public.consultar_adequacao()->>'precisa_adequacao')::boolean then raise exception 'Adequação inicial indevida'; end if;
    begin
        update public.assinaturas set limite_audios=999;
        raise exception 'Cliente pode alterar assinatura';
    exception when insufficient_privilege then null; end;
    begin
        perform public.reservar_audio(a,gen_random_uuid(),1000);
        raise exception 'Cliente pode reservar áudio diretamente';
    exception when insufficient_privilege then null; end;
    insert into public.movimentacoes(user_id,tipo_movimentacao,descricao,valor,categoria,forma_pagamento,data)
    select a,'saida','Sanidade '||g,1,'Teste','Pix',current_date from generate_series(1,100) g;
    v:=public.consultar_franquias();
    if (v->'movimentacoes'->>'consumidas')::int<>100 or (v->'categorias'->>'ativas')::int<>1 then raise exception 'Consumo ou categoria automática incorretos'; end if;
    begin
        insert into public.movimentacoes(user_id,tipo_movimentacao,descricao,valor,categoria,forma_pagamento,data)
        values(a,'saida','Excesso',1,'Teste','Pix',current_date);
        raise exception using errcode='XX000',message='Limite de movimentações não bloqueou';
    exception when sqlstate 'P0001' then
        if sqlerrm not like 'Limite de movimentações%' then raise; end if;
    end;
    select id into mov from public.movimentacoes limit 1;
    delete from public.movimentacoes where id=mov;
    if (public.consultar_franquias()->'movimentacoes'->>'consumidas')::int<>100 then raise exception 'Exclusão devolveu franquia'; end if;
    begin
        insert into public.movimentacoes(user_id,tipo_movimentacao,descricao,valor,categoria,forma_pagamento,data)
        values(b,'saida','Terceiro',1,'Teste','Pix',current_date);
        raise exception 'Cliente pode criar movimentação alheia';
    exception when insufficient_privilege then null; end;
end; $$;
reset role;
set local role service_role;
do $$
declare a uuid:=current_setting('homologacao.usuario_a')::uuid; op uuid; v jsonb;
begin
    for i in 1..15 loop
        op:=gen_random_uuid();
        perform public.reservar_audio(a,op,1000);
        perform public.finalizar_audio(a,op,'interpretado');
    end loop;
    begin
        perform public.reservar_audio(a,gen_random_uuid(),1000);
        raise exception using errcode='XX000',message='Limite de áudios não bloqueou';
    exception when sqlstate 'P0001' then
        if sqlerrm not like 'Limite de áudios%' then raise; end if;
    end;
end; $$;
reset role;
-- Remoção do fator torna a sessão inválida, mesmo se os claims ainda dizem AAL2.
delete from auth.mfa_factors where user_id=current_setting('homologacao.usuario_a')::uuid;
set local role authenticated;
do $$ begin
    if exists(select 1 from public.assinaturas) or exists(select 1 from public.movimentacoes) then raise exception 'MFA revogado pôde acessar dados'; end if;
    begin
        perform public.sincronizar_assinatura();
        raise exception 'Sessão revogada pôde sincronizar assinatura';
    exception when insufficient_privilege then null; end;
end; $$;
reset role;
rollback;
