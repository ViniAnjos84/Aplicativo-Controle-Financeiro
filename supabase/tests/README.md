# Testes de planos e assinaturas

## Etapa 1 — Fundação dos planos e assinaturas

A migração `../migrations/20261216232716_fundacao_planos_assinaturas.sql` está nesta branch de desenvolvimento; **não foi aplicada ao Supabase hospedado**. Ela cria apenas `planos`, `assinaturas`, `ciclos_assinatura`, `historico_consumo` e `historico_assinaturas`, suas políticas e funções internas, bem como um gatilho `AFTER INSERT` em `auth.users` para atribuição inicial. Nenhuma tabela operacional do aplicativo é alterada.

## Testar localmente

Na raiz do repositório, com Node.js e npm:

```bash
npm ci --prefix supabase/tests
npm test --prefix supabase/tests
```

O teste da etapa 1 usa PostgreSQL em WASM (PGlite) e simula as tabelas e as funções de sessão/MFA do Supabase Auth. Não usa dados reais, credenciais, conexão com o projeto ou alterações na produção. Valida DDL, provisionamento, atribuições administrativas, ciclos, integridade, RLS, negação de escrita e sessões inválidas. Isso não substitui os testes de integração do Supabase Auth, Data API e advisors em um projeto de homologação.

## Decisões e limites da etapa 1 (migração de fundação)

- `planos`: versões do catálogo; `NULL` nos limites significa ilimitado. No modelo Personalizável, os campos não preenchidos são somente placeholders e exigem condições completas na atribuição. Preço em centavos; planos pagos permanecem sem preço definido.
- `assinaturas`: uma assinatura não encerrada por usuário, com cópia das condições contratadas. A atribuição administrativa é interna, somente via papel proprietário/SQL Editor, e não confirma pagamentos nem representa o fluxo comercial de upgrade/downgrade.
- `ciclos_assinatura`: um ciclo não encerrado por usuário. Gratuito com mês calendário no fuso `America/Sao_Paulo`, pagos com um mês a partir da atribuição; as fronteiras são início inclusivo e fim exclusivo para futuras validações.
- Contas existentes receberão o Gratuito e seu ciclo inicial com contadores zerados somente quando a migração for aplicada. A fiscalização operacional é adicionada pela migração da etapa 2; a adequação obrigatória dos cadastros fica para a etapa 3. O histórico financeiro existente permanece intacto.
- `historico_consumo` permite representar reserva, consumo e liberação de áudios e consumo de movimentações de todas as origens. A contabilização atômica é acrescentada na etapa 2.
- RLS exige propriedade dos dados quando aplicável, AAL2, sessão MFA ainda válida e ausência de senha inicial pendente, reutilizando `security_internal.sessao_mfa_valida()` e `security_internal.senha_inicial_pendente()` existentes no projeto. Cliente autenticado tem somente `SELECT`; `anon` não tem acesso. Credenciais administrativas nunca devem ser disponibilizadas ao frontend.
- Os históricos são preservados durante as mudanças de plano; a exclusão da conta Auth remove seus registros dependentes. Créditos adicionais, regras comerciais completas de vigência/renovação/tolerância, gateway e interface não fazem parte da fundação.
- A migração pressupõe as funções de segurança já implantadas no Supabase atual. Antes de qualquer implantação, testar em homologação e executar os advisors, verificar o provisionamento real de novas contas e revisar as dependências de migrações existentes. Não reexecutar o arquivo manualmente em um banco onde já foi aplicado.

## Etapa 2 — Fiscalização de franquias

Migração `../migrations/20261216233640_controle_franquias.sql`. **Não aplicada à produção.** A infraestrutura de testes inicia um PostgreSQL 17.11 dedicado, com dados fictícios, em diretório temporário e TCP loopback. Não há URL de projeto, credenciais reais ou conexão externa ao banco. Para rodar somente esta etapa, `npm run test:franquias --prefix supabase/tests` (requer binário suportado pelo embedded-postgres). A execução completa `npm test --prefix supabase/tests` também repete a etapa 1.

### Regras implementadas

- Movimentações novas são contabilizadas somente após o INSERT efetivo. Edições, exclusões, falhas e `ON CONFLICT DO NOTHING` não consomem unidades. A data financeira não determina o período de consumo. A chave `identificador_operacao` permite tornar retries idempotentes, inclusive após exclusão do registro, desde que o futuro frontend/backend reaproveite a mesma chave. O frontend atual ainda não envia essa chave explicitamente; um novo UUID é gerado no banco.
- Registros anteriores à fiscalização são preservados, com origem `historico` (não conhecida) e sem débito retroativo de franquia. Novos registros do cliente são `manual`; origens `audio`, `texto`, `importacao` exigem papel confiável do backend. A interface de importação não faz parte desta etapa.
- A tabela `categorias` é preenchida com nomes distintos normalizados a partir do histórico, sem alterar os textos originais. O formulário manual atual pode criar uma categoria ao registrar a movimentação, atomicamente. Nomes históricos vazios, marcadores de informações faltantes e nomes fora das condições de cadastro não são convertidos em categorias.
- Categorias, fontes e formas adicionais são contadas pelo total ativo. Pix, Dinheiro, Débito e Crédito são padrões, fora da franquia; ambiente acadêmico não participa. Renomear conserva o mesmo cadastro e sincroniza o nome dos vínculos. Excluir o cadastro limpa somente o vínculo textual nas movimentações, preservando valores, tipo e data. A interface de seleção de categorias e avisos serão adequados depois.
- Cadastros legados excedentes não são removidos automaticamente. A criação/reativação de novas opções excedentes é rejeitada. O campo `ativo` é controlado pelo servidor, não pelo usuário; rotina obrigatória de seleção no downgrade será feita na etapa 3. As movimentações já vinculadas a um cadastro bloqueado continuam consultáveis e editar campos não vinculados é permitido.
- `reservar_audio` reserva saldo antes da chamada à IA, com chave de operação estável e duração em milissegundos (máximo padrão 30.000). `nova_reserva=false` significa que a operação já existe; não autoriza outra chamada à IA. `finalizar_audio` consome uma unidade para `interpretado`, `parcial` e `nao_financeiro`, ou libera a reserva para `falha_tecnica`. A finalização é idempotente e ocorre no ciclo original, mesmo após upgrade/renovação. As duas RPCs são exclusivamente `service_role`; a futura Edge Function deverá autenticar e validar MFA/propriedade, medir a duração do arquivo real e lidar com reservas abandonadas de forma segura. Não liberar automaticamente uma reserva sem determinar se houve processamento.
- O Gratuito inicia um novo mês calendário sob demanda (sem acumular). Pago expirado não cria nova franquia sem confirmação; se o status de tolerância já foi definido pelo backend, utiliza apenas o saldo anterior até o prazo configurado. A transição automática para tolerância/downgrade e a renovação paga serão implementadas na etapa 4.
- `consultar_franquias` é RPC de leitura, sem parâmetro de usuário, com RLS e as proteções de MFA existentes. Fornece contadores, reservas, limites, validade do ciclo e benefício de relatórios; `null` em um limite significa ilimitado. A aplicação do acesso visual/serviços de relatórios depende da integração futura.
- As mutações serializam por usuário, atualizam a revisão do contrato e usam transações, restrições e índices únicos. O teste com conexões independentes confirma que apenas uma operação concorrente obtém a última vaga de cada recurso; snapshots antigos em REPEATABLE READ falham sem ultrapassar limites.

Ainda é necessária homologação com Supabase Auth/Data API reais, advisors e verificação da sequência de migrações antes de qualquer publicação. Nenhuma alteração definitiva foi executada no projeto Supabase atual.
