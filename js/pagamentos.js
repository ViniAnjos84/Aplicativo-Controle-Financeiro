// Catálogos retornados pelo banco: somente os ativos podem ser usados em novos registros.
const PAGAMENTO_AMBIENTE='principal';
const PAGAMENTOS_PADRAO=['Pix','Dinheiro','Débito','Crédito'];
let pagamentosPersonalizados=[],fontesPersonalizadas=[],categoriasPersonalizadas=[];
const configuracoesCadastros=[
 {recurso:'categorias',tabela:'categorias',form:'form-categoria',input:'nova-categoria',lista:'lista-categorias',feedback:'categoria-feedback',prefixo:'categorias',singular:'Categoria'},
 {recurso:'formas_adicionais',tabela:'formas_pagamento',form:'form-pagamento',input:'novo-pagamento',lista:'lista-pagamentos',feedback:'pagamento-feedback',prefixo:'formas',singular:'Forma de pagamento'},
 {recurso:'fontes',tabela:'fontes_pagamento',form:'form-fonte',input:'nova-fonte',lista:'lista-fontes',feedback:'fonte-feedback',prefixo:'fontes',singular:'Fonte de pagamento'}
];
function cadastrosPara(config){
 return config.recurso==='categorias'?categoriasPersonalizadas:config.recurso==='formas_adicionais'?pagamentosPersonalizados:fontesPersonalizadas;
}
function nomesPagamentos(){return [...PAGAMENTOS_PADRAO,...pagamentosPersonalizados.filter(p=>p.ativo).map(p=>p.nome)]}
function feedbackCadastro(config,msg,erro=false){
 const el=document.getElementById(config.feedback);el.textContent=msg;el.dataset.erro=String(erro);
}
function renderizarListaCadastro(config){
 const lista=document.getElementById(config.lista),registros=cadastrosPara(config);
 lista.replaceChildren();
 if(config.recurso==='formas_adicionais')for(const nome of PAGAMENTOS_PADRAO){
  const item=assinaturaElemento('li','');item.append(assinaturaElemento('span','',nome),assinaturaElemento('small','','Padrão'));lista.append(item);
 }
 for(const cadastro of registros){
  const item=assinaturaElemento('li',''),nome=assinaturaElemento('span','assinatura-cadastro-nome',cadastro.nome);
  if(!cadastro.ativo)nome.append(assinaturaElemento('small','assinatura-bloqueado-tag','Bloqueado'));
  const acoes=assinaturaElemento('div','payment-actions');
  if(cadastro.ativo)acoes.append(assinaturaBotao('Renomear','',()=>void alterarCadastro(config,cadastro,'renomear')));
  else acoes.append(assinaturaBotao('Reativar','',()=>void alterarCadastro(config,cadastro,'reativar'),!disponivelAssinatura(config.recurso)));
  acoes.append(assinaturaBotao('Excluir','',()=>void alterarCadastro(config,cadastro,'excluir')));
  item.append(nome,acoes);lista.append(item);
 }
 if(!lista.children.length){const item=assinaturaElemento('li','');item.append(assinaturaElemento('small','','Nenhum cadastro.'));lista.append(item)}
 const r=assinaturaEstado?.franquias[config.recurso],b=document.getElementById(config.form).querySelector('button[type="submit"]');
 document.getElementById(config.prefixo+'-contagem').textContent=r?r.ativas+' / '+(r.limite===null?'∞':r.limite)+' ativos':'';
 const limite=document.getElementById(config.prefixo+'-limite');limite.hidden=!r||disponivelAssinatura(config.recurso);
 limite.textContent=limite.hidden?'':'Limite atingido. Exclua um cadastro ativo para liberar uma vaga ou consulte os planos.';
 b.disabled=!acessoAssinatura()||!disponivelAssinatura(config.recurso);
}
function renderizarCadastrosAssinatura(a){
 categoriasPersonalizadas=a.categorias.cadastros;
 pagamentosPersonalizados=a.formas_adicionais.cadastros;
 fontesPersonalizadas=a.fontes.cadastros;
 for(const config of configuracoesCadastros)renderizarListaCadastro(config);
}
function validarCadastro(config,nome,ignorarId=null){
 const valor=nome.trim().replace(/\s+/g,' ');
 if(!valor||valor.length>100)throw new Error('Informe um nome com até 100 caracteres.');
 if(cadastrosPara(config).some(c=>String(c.id)!==String(ignorarId)&&normalizar(c.nome)===normalizar(valor))||
    (config.recurso==='formas_adicionais'&&PAGAMENTOS_PADRAO.some(p=>normalizar(p)===normalizar(valor))))throw new Error('Esse nome já está cadastrado.');
 return valor;
}
let operacaoCadastro=null;
async function alterarCadastro(config,cadastro,acao,nome=null){
 if(operacaoCadastro||!acessoAssinatura()||dashboard.hidden)return;
 if((acao==='adicionar'||acao==='reativar')&&!permitirRecursoAssinatura(config.recurso))return;
 const geracao=geracaoMfa,idAssinatura=assinaturaAtual().id,op={};operacaoCadastro=op;
 const vigente=()=>geracao===geracaoMfa&&operacaoCadastro===op&&!recuperandoSenha;
 const form=document.getElementById(config.form),botao=form.querySelector('button[type="submit"]');
 let enviando=false;
 try{
  const singular=config.singular.toLowerCase();
  if(acao==='renomear'){
   nome=await abrirDialogoApp({titulo:'Renomear '+singular,mensagem:'Informe o novo nome para este cadastro.',confirmar:'Salvar nome',entrada:{rotulo:'Novo nome',valor:cadastro.nome,maximo:100,validar:valor=>validarCadastro(config,valor,cadastro.id)}});
   if(nome===null)return;
  }
  if(acao==='excluir'&&await abrirDialogoApp({titulo:'Excluir '+singular+'?',mensagem:'Ao excluir “'+cadastro.nome+'”, o vínculo será removido das movimentações que usam esse cadastro, mas os registros e valores serão preservados.',confirmar:'Excluir',perigo:true})!==true)return;
  if(acao==='reativar'&&await abrirDialogoApp({titulo:'Reativar '+singular+'?',mensagem:'“'+cadastro.nome+'” voltará a estar disponível para novos registros. Será utilizada uma vaga do seu plano.',confirmar:'Reativar'})!==true)return;
  if(!vigente()||!acessoAssinatura()||dashboard.hidden||assinaturaAtual()?.id!==idAssinatura)return;
  if(cadastro){
   const atual=cadastrosPara(config).find(c=>String(c.id)===String(cadastro.id));
   if(!atual||atual.nome!==cadastro.nome||atual.ativo!==cadastro.ativo){feedbackCadastro(config,'O cadastro foi atualizado. Verifique e tente novamente.',true);return}
  }
  if((acao==='adicionar'||acao==='reativar')&&!permitirRecursoAssinatura(config.recurso))return;
  enviando=true;feedbackCadastro(config,'');botao.disabled=true;
  const {data:{user},error:authError}=await cliente.auth.getUser();
  if(!vigente()||!acessoAssinatura()||dashboard.hidden||assinaturaAtual()?.id!==idAssinatura)return;
  if(authError||!user||user.id!==assinaturaUsuario?.id)throw new Error('Faça login novamente.');
  if(acao==='reativar'){
   await respostaAssinatura(cliente.rpc('reativar_cadastro',{p_assinatura_id:idAssinatura,p_recurso:config.recurso,p_cadastro_id:String(cadastro.id)}));
  }else{
   let query;
   if(acao==='adicionar'){
    const payload={nome:validarCadastro(config,nome),user_id:user.id};
    if(config.recurso==='formas_adicionais')payload.ambiente=PAGAMENTO_AMBIENTE;
    query=cliente.from(config.tabela).insert(payload);
   }else{
    query=acao==='renomear'?cliente.from(config.tabela).update({nome:validarCadastro(config,nome,cadastro.id)}):cliente.from(config.tabela).delete();
    query=query.eq('user_id',user.id).eq('id',String(cadastro.id));
    if(config.recurso==='formas_adicionais')query=query.eq('ambiente',PAGAMENTO_AMBIENTE);
   }
   const rows=await respostaAssinatura(query.select('id'));if(!rows?.length)throw new Error('Cadastro não encontrado ou sem permissão.');
  }
  if(!vigente())return;
  if(acao==='renomear'||acao==='excluir')await recarregar(geracao);
  else await atualizarEstadoAssinatura({forcar:true});
  if(!vigente()||!acessoAssinatura())return;
  if(acao==='adicionar')document.getElementById(config.input).value='';
  feedbackCadastro(config,({adicionar:'Cadastro adicionado.',renomear:'Cadastro renomeado.',excluir:'Cadastro excluído. Movimentações preservadas.',reativar:'Cadastro reativado.'})[acao]);
 }catch(e){
  if(vigente()){
   const msg=e.message||'Não foi possível alterar o cadastro.';
   await atualizarEstadoAssinatura({forcar:true});
   if(vigente()&&acessoAssinatura())feedbackCadastro(config,msg,true);
  }
 }finally{
  if(operacaoCadastro===op){const sessaoVigente=vigente();operacaoCadastro=null;if(enviando){if(sessaoVigente&&acessoAssinatura())renderizarListaCadastro(config);else botao.disabled=!acessoAssinatura()||!disponivelAssinatura(config.recurso)}}
 }
}
for(const config of configuracoesCadastros)document.getElementById(config.form).addEventListener('submit',e=>{
 e.preventDefault();void alterarCadastro(config,null,'adicionar',document.getElementById(config.input).value);
});
