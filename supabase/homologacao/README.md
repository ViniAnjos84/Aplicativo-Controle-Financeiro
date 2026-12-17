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
