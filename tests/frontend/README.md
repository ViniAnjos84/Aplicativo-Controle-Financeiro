# Etapa 5 — Interface de planos e assinaturas

A implementação reutiliza o aplicativo HTML/CSS/JS original. Não há novos serviços de pagamento ou de IA e o frontend não recebe chaves privilegiadas.

## Testes isolados
Na raiz do repositório, com Node.js 20 ou superior:

```bash
npm ci --prefix tests/frontend
npm exec --prefix tests/frontend -- playwright install chromium
npm test --prefix tests/frontend
```

A suíte inicia um servidor HTTP local e abre o aplicativo original no Chromium com a biblioteca Supabase substituída **somente no servidor de testes** por um cliente simulado, com dados fictícios. Todos os acessos externos são bloqueados. Os valores de R$ 10 e R$ 20 em cenários pagos são meros dados de teste; os preços comerciais permanecem indefinidos. Não é possível acessar o ambiente produtivo usando a simulação.

Os testes verificam, em 390px e 1280px: plano atual e quatro ofertas, franquias, navegação, limites de cadastro, gravação e movimentação, reativação com vaga, edição preservando vínculos antigos, acesso a relatórios, bloqueio antes da consulta às finanças, persistência após reload e Escape, escolha exata, IDs bigint como texto, recuperação de erro, bloqueio durante sessão ativa, cancelamento/revogação/downgrade e tolerância. Defina `STAGE5_SCREENSHOTS` para um diretório existente caso deseje capturas dos cenários; `CHROMIUM_PATH` é opcional para usar um Chromium instalado em outro caminho.

Os testes do banco continuam separados: `npm test --prefix supabase/tests`. O teste simulado do navegador não substitui a homologação com Supabase Auth, Data API, RLS, serviço de atualização da PWA e um microfone real.

## Diálogos do aplicativo

Execute também `node tests/frontend/dialogos.cjs` e `node tests/frontend/visuais-assinaturas.cjs` para verificar a lógica dos diálogos, textos, seleção e estado de renovação sem Chromium. A suíte de navegador verifica confirmações e cancelamentos de cadastros, alteração de plano, MFA e atualização PWA, além de rejeitar qualquer diálogo JavaScript nativo. O consentimento de instalação emitido pelo próprio navegador não é personalizável.

A lista acumulada das verificações manuais das correções visuais está em [HOMOLOGACAO_VISUAL.md](HOMOLOGACAO_VISUAL.md).

## Homologação com o banco real (somente ambiente separado)

1. Preparar um Supabase de homologação com as tabelas e funções de segurança já existentes (MFA/sessão válida/senha inicial), sem copiar dados pessoais desnecessários.
2. Aplicar as quatro migrações em ordem e verificar as políticas e os advisors. Configurar Cron apenas depois de homologar, conforme `supabase/operacional/agendar_vencimentos.sql`.
3. Em uma cópia local da branch, configurar a URL e a chave **publicável** de homologação em `js/config.js` e trocar a origem Supabase em `connect-src` da CSP do `index.html` pela origem de homologação. Nunca inserir credencial de serviço no frontend. Servir por localhost ou HTTPS. Em PWA instalada, testar atualização para o cache v26 ou usar instalação separada.
4. Entrar com MFA válido, abrir Planos e Configurações, conferir contadores do banco, simular administrativamente usuários Gratuito/Plus/Premium/Personalizável e excedentes em homologação.
5. Testar troca de plano com modal obrigatório, expiração, logout/retorno, sessão MFA revogada, limite de 100 movimentações, edição/exclusão, e duas abas concorrentes. Confirmar que o bloqueio do banco continua efetivo mesmo ao alterar a interface.
6. Não publicar esta branch na URL produtiva apontando para o banco antigo: sem as migrações, a verificação da assinatura falha de forma fechada. A produção continua intacta.

## Integração

- `js/assinaturas.js` executa `sincronizar_assinatura` antes de carregar o financeiro, lê o contrato e o catálogo por RLS e consulta as franquias e a adequação. Atualiza depois de operações relevantes e a cada minuto/retorno à tela quando ativo. Dados inconsistentes/indisponíveis bloqueiam o painel e permitem atualizar ou sair.
- A página Planos apresenta a franquia usada, reservada e restante, limites atuais, preços contratados, ciclo mensal, tolerância e alterações agendadas. Preço não definido não aparece como grátis. O usuário pode agendar cancelamento/downgrade válido e revogar antes do vencimento. Contratação/upgrade pagos e negociação personalizada não executam cobrança nesta etapa.
- O modal obrigatório permite selecionar apenas cadastros atualmente ativos, exatamente até o limite de cada grupo excedente. Envia a seleção de forma atômica à RPC `regularizar_cadastros`. Não oferece desativação/alternância livre e não apaga registros antigos. A reativação de bloqueados ocorre nas configurações, somente com vaga, por RPC.
- Categorias agora são consultadas da tabela/catálogo via RPC, não deduzidas do histórico. O menu de novas movimentações apresenta apenas cadastros ativos, mais as formas padrão. Em edição, preserva o vínculo original histórico sem mandar um UPDATE desnecessário. Renomear/excluir usa as operações normais protegidas por RLS e recarrega os registros; mov. sem categoria/forma continua somando nos gráficos como “Não informada”. A exclusão de cadastro não devolve franquia de movimentações.
- Os controles visuais são conveniência; as validações reais permanecem no PostgreSQL. O novo formulário manual envia UUID de operação estável até fechar/reabrir o formulário. O microfone é local, consulta a franquia e para após até 30 segundos; não envia nem consome áudio. A confirmação pela IA ainda será implementada. Relatórios continuam em desenvolvimento, exibindo a disponibilidade conforme o contrato.
