# Assinaturas de cortesia

A migração `20261220163357_cortesia_assinaturas.sql` cria a condição de cortesia em `assinaturas`, sem criar novo plano nem modificar o catálogo. Foi validada em PostgreSQL 17 descartável e aplicada ao banco principal em 20/12/2026. A branch de homologação ainda precisa receber esta migração antes de usar o frontend atualizado.

## Administração (somente proprietário / SQL Editor)

A cortesia é concedida sobre um contrato pago **administrativo** ativo. Não use sobre um contrato do gateway: seu cancelamento financeiro exige fluxo próprio. Antes de conceder a uma conta gratuita, atribua um plano administrativo com a função já existente, após conferir a identidade do usuário. Não registre o e-mail ou UUID real em uma migração reutilizável.

Exemplo com e-mail fictício, substitua somente pelo destinatário confirmado:

```sql
select security_internal.conceder_cortesia(
    (select id from auth.users where lower(email)='usuario@example.invalid'),
    null,  -- permanente; ou timestamp futuro para cortesia temporária
    'Motivo da concessão'
);
```

Para ajustar o prazo, execute a mesma função com outro fim futuro ou nulo. Repetir a mesma concessão não reinicia o ciclo nem a franquia.

Revogação imediata (retorna ao Gratuito e exige regularização caso haja excedentes):

```sql
select security_internal.revogar_cortesia(
    (select id from auth.users where lower(email)='usuario@example.invalid'),
    'Motivo da revogação'
);
```

- Sem cobrança, tolerância de inadimplência ou cancelamento/downgrade pelo cliente; propostas antigas ficam inválidas.
- Preserva histórico, ciclo e consumo atuais; renova o período mensal pela âncora original, sem acúmulo. A sincronização da interface, o job de vencimentos quando ativado e o primeiro consumo após o vencimento renovam a cortesia sob o mesmo lock de conta.
- A cortesia temporária expira no instante definido, sem tolerância, e a conta retorna ao Gratuito durante a sincronização ou job. Até processar, a RLS nega operações; cortesia permanente continua vigente mesmo quando o job estiver desativado.
- Campos e funções de concessão/revogação não são graváveis/executáveis por `authenticated`, `anon` ou `service_role`. As regras RLS e MFA permanecem.
- Não é necessário ativar o cron global para a cortesia permanente. O job continua dependente da autorização operacional antes do lançamento.

## Testes

`npm test --prefix supabase/tests` executa as quatro suítes existentes, incluindo novos cenários de cortesia na suíte de ciclo comercial. Os testes são isolados e simulam passagem de tempo, concorrência, isolamento, renovação, expiração e revogação, sem usar contas reais.

Frontend: execute `node tests/frontend/visuais-assinaturas.cjs`, `node tests/frontend/dialogos.cjs` e, com Chromium/Playwright disponíveis, `npm test --prefix tests/frontend`. O teste de navegador contém cenários de cortesia permanente e temporária.
