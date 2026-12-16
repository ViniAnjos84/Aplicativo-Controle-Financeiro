# Etapa 1 — Fundação dos planos e assinaturas

A migração `../migrations/20261216232716_fundacao_planos_assinaturas.sql` está nesta branch de desenvolvimento; **não foi aplicada ao Supabase hospedado**. Ela cria apenas `planos`, `assinaturas`, `ciclos_assinatura`, `historico_consumo` e `historico_assinaturas`, suas políticas e funções internas, bem como um gatilho `AFTER INSERT` em `auth.users` para atribuição inicial. Nenhuma tabela operacional do aplicativo é alterada.

## Testar localmente

Na raiz do repositório, com Node.js e npm:

```bash
npm ci --prefix supabase/tests
npm test --prefix supabase/tests
```

O teste usa PostgreSQL em WASM (PGlite) e simula as tabelas e as funções de sessão/MFA do Supabase Auth. Não usa dados reais, credenciais, conexão com o projeto ou alterações na produção. Valida DDL, provisionamento, atribuições administrativas, ciclos, integridade, RLS, negação de escrita e sessões inválidas. Isso não substitui os testes de integração do Supabase Auth, Data API e advisors em um projeto de homologação.

## Decisões e limites da etapa

- `planos`: versões do catálogo; `NULL` nos limites significa ilimitado. No modelo Personalizável, os campos não preenchidos são somente placeholders e exigem condições completas na atribuição. Preço em centavos; planos pagos permanecem sem preço definido.
- `assinaturas`: uma assinatura não encerrada por usuário, com cópia das condições contratadas. A atribuição administrativa é interna, somente via papel proprietário/SQL Editor, e não confirma pagamentos nem representa o fluxo comercial de upgrade/downgrade.
- `ciclos_assinatura`: um ciclo não encerrado por usuário. Gratuito com mês calendário no fuso `America/Sao_Paulo`, pagos com um mês a partir da atribuição; as fronteiras são início inclusivo e fim exclusivo para futuras validações.
- Contas existentes receberão o Gratuito e seu ciclo inicial com contadores zerados somente quando a migração for aplicada. O consumo real e a adequação dos cadastros ficam para as próximas etapas. O histórico financeiro existente permanece intacto.
- `historico_consumo` permite representar reserva, consumo e liberação de áudios e consumo de movimentações de todas as origens. A contabilização atômica será implementada depois; neste momento não há vinculação obrigatória com as operações reais.
- RLS exige propriedade dos dados quando aplicável, AAL2, sessão MFA ainda válida e ausência de senha inicial pendente, reutilizando `security_internal.sessao_mfa_valida()` e `security_internal.senha_inicial_pendente()` existentes no projeto. Cliente autenticado tem somente `SELECT`; `anon` não tem acesso. Credenciais administrativas nunca devem ser disponibilizadas ao frontend.
- Os históricos são preservados durante as mudanças de plano; a exclusão da conta Auth remove seus registros dependentes. Créditos adicionais, regras de vigência/renovação/tolerância, fluxo comercial, gateway, interface, bloqueio de cadastros e fiscalização de limites operacionais não fazem parte desta etapa.
- A migração pressupõe as funções de segurança já implantadas no Supabase atual. Antes de qualquer implantação, testar em homologação e executar os advisors, verificar o provisionamento real de novas contas e revisar as dependências de migrações existentes. Não reexecutar o arquivo manualmente em um banco onde já foi aplicado.
