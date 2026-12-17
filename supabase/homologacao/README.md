# Ambiente isolado de homologação dos planos

**Não mesclar esta branch na main ou na feature/planos-assinaturas.** A configuração do cliente é exclusiva do Supabase de homologação: https://fdsvncrgcineyolnjmwc.supabase.co. Não contém chave secreta nem dados de usuários de produção.

## Banco
O projeto novo foi inicializado com `estrutura_base.sql`, que contém exclusivamente o DDL, permissões, funções, gatilhos e RLS das seis tabelas originais. Em seguida foram aplicadas as quatro migrações da pasta `supabase/migrations`, na ordem dos arquivos. A tabela planos contém os quatro planos definidos; nenhuma conta ou movimentação de produção foi copiada.

O histórico remoto de migrações registra versões atribuídas pelo serviço durante a aplicação, distintas dos timestamps dos arquivos. Não reaplicar automaticamente por db push sem reconciliar o histórico. Não executar estrutura_base.sql novamente no projeto já provisionado.

`teste_sanidade.sql` simula dois usuários, o contexto JWT, MFA, alteração de senha e franquias em uma transação revertida. Não testa a emissão de tokens pelo Supabase Auth. O script não deve ser executado em produção.

A extensão pg_cron está habilitada, com o agendamento de vencimentos (`supabase/operacional/agendar_vencimentos.sql`) ativo a cada minuto, somente neste projeto.

## Cloudflare Pages
Criar um projeto Pages separado, com o mesmo repositório e branch de produção `homologacao-planos`. Framework: None. Comando de build vazio; diretório de saída: raiz do repositório. Não apontar o site de produção para esta branch.

## Configuração manual de Auth
Conferir no painel as configurações do provedor de e-mail, habilitação de cadastro de acordo com produção, TOTP, senha mínima de 12 caracteres e respectivos requisitos de complexidade, mudança segura de senha e mudança segura de e-mail. A configuração do Auth não é copiada por DDL. Depois que o Pages gerar a URL de homologação, configurar Site URL e lista de redirects autorizados com esse endereço. Criar contas exclusivamente fictícias para homologação; não reutilizar credenciais de produção. Testar login, troca inicial de senha, MFA, recuperação de senha, renovação de sessão e regras de franquia pela interface.

Integração de cobrança real e processamento real de áudio permanecem fora desta preparação.

## PENDÊNCIA IMPEDITIVA DO MERGE — primeiro acesso pelo PC (17/12/2026)

O usuário relatou que, ao tentar acessar uma conta recém-criada de homologação pelo endereço publicado no Cloudflare Pages em um PC, recebeu uma indicação de senha incorreta; no celular, conseguiu realizar o primeiro acesso, cadastrar TOTP e definir a senha definitiva. Causa ainda não determinada. O teste HTTP de duas contas também parou no login da conta A com HTTP 400; os logs de Auth registraram `invalid_credentials`. Esse registro não comprova que os dois sintomas tenham a mesma causa.

**Não considerar a regressão de primeiro acesso validada, nem mesclar a funcionalidade de planos na main, antes de validar esta pendência com o usuário.** Reproduzir o fluxo com uma conta de homologação nova no PC, em sessão limpa, confirmar a URL/configuração do Supabase, conferir teclado/preenchimento automático sem expor credenciais, confrontar as tentativas com Auth logs e confirmar login, MFA e troca inicial de senha. Comparar com o comportamento no celular. Se reproduzível, corrigir e repetir os testes antes do merge. A branch de homologação nunca deve ser mesclada diretamente na main.

## Resultados da homologação em 17/12/2026

- 10 testes funcionais validados pelo usuário: autenticação, uso e limite de franquia, cadastros, Plus, Premium e agendamento, adequação após downgrade, tolerância, renovação e retorno por inadimplência.
- `supabase/tests/homologacao_api.py`: 30 verificações HTTP aprovadas pelo usuário em uma conta de teste; o banco confirmou ausência de alteração indevida, preços e franquias preservados.
- `supabase/tests/homologacao_concorrencia.py`: 48 verificações HTTP aprovadas pelo usuário em duas contas efetivamente autenticadas com MFA. Mesmo identificador concorrente: HTTP 201 + HTTP 409 / 23505, um registro e um consumo. Reenvio de identificador excluído: 409 / 23505. Última vaga com identificadores distintos: HTTP 201 + HTTP 400 / P0001. Leitura, alteração, criação e exclusão alheias bloqueadas (leitura/edição/exclusão com HTTP 200 e nenhuma linha, quando aplicável). Banco conferido: conta nova com 100 eventos e 100 identificadores únicos, 99 movimentações e nenhuma alteração indevida; conta inicial preservada.

Total: 10 testes funcionais + 78 verificações HTTP aprovadas. A pendência impeditiva de primeiro acesso pelo PC continua aberta; sucesso dos scripts não a encerra. Pagamento e áudio reais não foram integrados nesta fase.
