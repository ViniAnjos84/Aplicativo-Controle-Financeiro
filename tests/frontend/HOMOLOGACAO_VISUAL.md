# Homologação acumulada — planos e assinaturas

Status: pendente de uma rodada única ao finalizar as correções visuais (solicitado em 17/12/2026).
Ambiente: **homologação**, nunca produção. Não é necessário trocar de plano após cada correção.
Antes de começar, atualizar o site/PWA e confirmar que a publicação inclui a versão atual. Não compartilhar credenciais nem dados financeiros reais.

## Correção visual 1 — diálogos próprios do aplicativo

- [ ] Excluir, renomear e reativar categorias, formas adicionais e fontes: modal próprio, identidade visual, rótulos claros; Voltar/Escape não alteram dados. Excluir preserva movimentações e valores; o nome removido aparece como Não informada. Renomear valida nome vazio/duplicado.
- [ ] Cancelar renovação, agendar mudança de plano e revogar alteração: modal próprio, confirmação consciente; Voltar não agenda nada.
- [ ] Remover autenticador secundário: modal próprio; cancelar preserva fator; último fator permanece protegido. Usar somente conta de teste com dois fatores e acesso garantido ao fator restante.
- [ ] Atualização PWA, se houver versão disponível: modal próprio, sem recarregar ao cancelar. A autorização de instalação do navegador é uma exceção nativa.

## Correção visual 2 — clareza, espaçamento e sucesso

- [ ] **Anexo 1:** no limite de áudios/movimentações, aviso explica o limite do plano e a próxima oportunidade de uso, sem a palavra “franquia”. A página de planos explica os limites, a renovação do Gratuito e dos pagos e as regras de registros e cadastros, com linguagem simples.
- [ ] **Anexo 2:** lista de categorias e aviso de exclusão com pelo menos 12 px de separação, sem sobreposição inclusive quando não há cadastros. Conferir também a lista de fontes.
- [ ] **Anexo 3:** Premium ativo mostra somente próxima renovação; mudança para Plus mostra apenas mudança agendada; cancelamento mostra somente retorno ao Gratuito (sem previsão conflitante de renovação). Ao revogar, volta a mostrar próxima renovação. Em tolerância, aparece somente o aviso de pagamento pendente. O período de uso não contradiz o estado.
- [ ] **Anexo 4:** com 10/10 categorias selecionadas (ou limite de outro grupo), as demais opções ficam cinza e não podem ser marcadas; as selecionadas continuam editáveis. Desmarcar libera outra opção. Confirmar seleção continua exigindo a quantidade correta.
- [ ] **Anexo 5:** agendamento, cancelamento e revogação exibem o modal de resultado com ícone verde, no mesmo padrão das movimentações, apenas após confirmar e consultar o estado da assinatura. Não há mensagem vermelha de sucesso. Verificar que o modal de sucesso original das movimentações continua funcionando.

## Ordem sugerida para minimizar trocas de plano

1. Conta Gratuito com limite esgotado: revisar página Planos, aviso de limite, cadastros e diálogos; testar no celular e, quando possível, no PC.
2. Na mesma conta de teste, preparar Premium em homologação, com 11 categorias ativas. Conferir estado ativo, agendar Plus e revogar; agendar cancelamento, conferir estado e revogar; agendar novamente o retorno ao Gratuito para exercer o downgrade final. Os agendamentos não exigem mudar de plano entre cada teste.
3. Quando o retorno ao Gratuito for simulado pelo procedimento administrativo de homologação já aprovado, conferir a seleção obrigatória e a reativação conforme vagas. A verificação de tolerância pode ser agrupada em cenário de vencimento, sem criar cobranças reais.
4. Em conta de teste apropriada, conferir MFA e atualização PWA quando disponíveis.
5. Antes do merge com a main, há uma pendência independente: validar o login inicial no PC. A criação de um usuário de teste relatou senha incorreta no PC, mas funcionou no celular, permitindo cadastro de MFA e nova senha. Investigar no ambiente separado, sem alterar contas reais.

Não executar alterações administrativas, pagamentos ou mudança de plano até o usuário pedir a rodada de testes. Os testes automatizados locais com dados fictícios permanecem separados da homologação real.
