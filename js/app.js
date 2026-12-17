let deletingIds=[],bulkBusy=false,bulkGeneration=0;
const escapar=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const loginScreen=document.getElementById('login-screen'), dashboard=document.getElementById('dashboard');
const form=document.getElementById('login-form'), aviso=document.getElementById('login-error');
const anoEl=document.getElementById('ano'),categoriaEl=document.getElementById('categoria');
let dados=[], cliente=null;
let inicializandoSessao=true;
const telaSessao=document.getElementById("session-loading");
const modal=document.getElementById('entry-dialog'),formEntry=document.getElementById('entry-form');let editingId=null,identificadorFormulario=null;
// Modal de resultado compartilhado com os fluxos de movimentações e assinaturas.
const feedbackMovimentacao=document.getElementById('movimentacao-feedback-dialog');
const estadosFeedbackMovimentacao={
 sucesso:{titulo:'Tudo certo!',mensagem:'Movimentação cadastrada com sucesso.',icone:'sucesso'},
 pendencias:{titulo:'Registrada com pendências',mensagem:'Movimentação registrada com pendências.',icone:'pendencias'},
 erro:{titulo:'Não foi possível confirmar',mensagem:'Não foi possível confirmar o cadastro da movimentação. Confira o histórico antes de tentar novamente.',icone:'erro'},
 atualizacao:{titulo:'Movimentação salva',mensagem:'A movimentação foi salva, mas não foi possível atualizar o painel. Atualize a página para conferir.',icone:'pendencias'}
};
function mostrarFeedbackMovimentacao(estado,geracao=geracaoMfa){
 if(!Object.hasOwn(estadosFeedbackMovimentacao,estado))return false;
 return mostrarFeedbackApp(estadosFeedbackMovimentacao[estado],geracao);
}
function mostrarFeedbackApp(resultado,geracao=geracaoMfa){
 if(geracao!==geracaoMfa||dashboard.hidden||recuperandoSenha)return false;
 feedbackMovimentacao.dataset.estado=resultado.icone;
 document.getElementById('movimentacao-feedback-titulo').textContent=resultado.titulo;
 document.getElementById('movimentacao-feedback-mensagem').textContent=resultado.mensagem;
 for(const icone of feedbackMovimentacao.querySelectorAll('[data-feedback-icone]'))icone.hidden=icone.dataset.feedbackIcone!==resultado.icone;
 if(!feedbackMovimentacao.open)feedbackMovimentacao.showModal();
 return true;
}
document.getElementById('movimentacao-feedback-ok').addEventListener('click',()=>feedbackMovimentacao.close());
function fecharFeedbackMovimentacao(){if(feedbackMovimentacao.open)feedbackMovimentacao.close()}
let salvandoMovimentacao=false;
function invalidarFormularioMovimentacao(){
 fecharFeedbackMovimentacao();
 if(modal.open)modal.close();
 formEntry.reset();
 document.getElementById('entry-error').textContent='';
}

function encerrarCarregamentoInicial(){telaSessao.hidden=true;document.documentElement.classList.remove('session-reload');}
function erroInicializacao(){document.documentElement.classList.remove('session-reload');telaSessao.hidden=false;document.getElementById("session-spinner").hidden=true;document.getElementById("session-loading-message").textContent="Não foi possível verificar sua sessão. Verifique a conexão e tente novamente.";document.getElementById("session-retry").hidden=false;}
// Reutiliza o skeleton após o MFA, sem mudar o fluxo da abertura inicial.
async function comCarregamentoPainel(acao){
 const interativo=!inicializandoSessao;
 const geracao=geracaoMfa;
 if(interativo){
  document.getElementById('session-spinner').hidden=false;
  document.getElementById('session-retry').hidden=true;
  document.getElementById('session-loading-message').textContent='Verificando sua sessão...';
  document.documentElement.classList.add('session-reload');
  telaSessao.hidden=false;
 }
 try{
  await acao(geracao);
  if(interativo&&geracao===geracaoMfa&&document.documentElement.classList.contains('session-reload'))encerrarCarregamentoInicial();
 }catch(erro){
  if(!interativo)throw erro;
  if(geracao!==geracaoMfa||recuperandoSenha)return;
  loginScreen.hidden=true;dashboard.hidden=true;
  for(const id of ['mfa-screen','recover-screen','reset-screen','first-password-screen'])document.getElementById(id).hidden=true;
  erroInicializacao();
 }
}
document.getElementById("session-retry").addEventListener("click",()=>location.reload());
function mostrarLogin(){limparAssinatura();invalidarFormularioMovimentacao();if(!inicializandoSessao)encerrarCarregamentoInicial();limparGraficoCategorias();limparGraficoFrequenciaPagamentos();renderizarPagamentos([]);limparHistoricosExtras();dados=[];limparSaldos();cancelarExclusaoLote();limparDadosMfa();loginScreen.hidden=false;dashboard.hidden=true;document.getElementById('mfa-screen').hidden=true;document.getElementById('recover-screen').hidden=true;document.getElementById('reset-screen').hidden=true;document.getElementById('first-password-screen').hidden=true;document.getElementById('login-password').value=''}
async function prosseguirAposMfa(usuario){
 await comCarregamentoPainel(async geracao=>{
  const {data,error}=await cliente.auth.getUser();
  if(geracao!==geracaoMfa||recuperandoSenha)return;
  if(error)throw error;
  if(!data.user)throw new Error('Sessão inválida.');
  if(data.user.app_metadata?.must_change_password===true){
   loginScreen.hidden=true;dashboard.hidden=true;document.getElementById('mfa-screen').hidden=true;
   document.getElementById('first-password-screen').hidden=false;
   document.getElementById('first-password-form').reset();
   document.getElementById('first-password-error').textContent='';
   document.getElementById('first-password').focus();
   return;
  }
  await carregarPainel(data.user,geracao);
 });
}
document.getElementById('first-password-form').addEventListener('submit',async evento=>{
 evento.preventDefault();
 const senha=document.getElementById('first-password').value;
 const confirmar=document.getElementById('first-password-confirm').value;
 const aviso=document.getElementById('first-password-error');
 const botao=document.getElementById('first-password-submit');
 aviso.textContent='';
 if(senha!==confirmar){aviso.textContent='As senhas não coincidem.';return;}
 botao.disabled=true;
 try{
  const {data:nivel,error:erroNivel}=await cliente.auth.mfa.getAuthenticatorAssuranceLevel();
  if(erroNivel)throw erroNivel;
  if(nivel.currentLevel!=='aal2')throw new Error('Confirme seu autenticador antes de trocar a senha.');
  const {error}=await cliente.auth.updateUser({password:senha});
  if(error)throw error;
  const {data,error:erroUsuario}=await cliente.auth.getUser();
  if(erroUsuario)throw erroUsuario;
  if(data.user?.app_metadata?.must_change_password===true)throw new Error('A alteração não foi confirmada pelo servidor. Tente novamente.');
  document.getElementById('first-password-screen').hidden=true;
  document.getElementById('first-password-form').reset();
  if(!data.user)throw new Error('Sessão inválida.');
  await comCarregamentoPainel(geracao=>carregarPainel(data.user,geracao));
 }catch(erro){aviso.textContent=erro.message||'Não foi possível trocar a senha.'}
 finally{botao.disabled=false}
});
document.getElementById('first-password-logout').addEventListener('click',async()=>{
 await cliente.auth.signOut();dados=[];mostrarLogin();
});
function mostrarPainel(){loginScreen.hidden=true;dashboard.hidden=false}
function configurarAnos(){const anos=[...new Set([...dados.map(m=>Number(m.data.slice(0,4))),new Date().getFullYear()])].sort((a,b)=>b-a);anoEl.innerHTML=anos.map(a=>`<option value="${a}">${a}</option>`).join('');anoEl.value=String(new Date().getFullYear());iniciarDatas('');configurarCredito(dados);configurarInvestimentos(dados);configurarCategorias();configurarFiltrosExtras()}
function configurarCategorias(){
 const categorias=[...new Map(dados.map(m=>[normalizar(m.categoria||'Não informada'),m.categoria||'Não informada'])).entries()].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR'));
 for(const id of ['categoria','credito-categoria']){
  const el=document.getElementById(id),selecionadas=valoresSelecionados(id);
  el.innerHTML='<option value="sistema:todas">Todas as categorias</option>'+categorias.map(([k,v])=>'<option value="'+escapar('valor:'+k)+'">'+escapar(v)+'</option>').join('');
  for(const o of el.options)o.selected=selecionadas.includes(o.value);
  montarMultiFiltro(id);
 }
}
let historicoPorPagina=20;
let historicoResumo=[],paginaHistorico=1;
function renderizarHistoricoResumo(){
 const aberto=document.getElementById('historico-toggle').getAttribute('aria-expanded')==='true';
 const corpo=document.getElementById('movimentacoes'),mais=document.getElementById('historico-mais');
 if(!aberto){corpo.replaceChildren();mais.hidden=true;return}
 const visiveis=historicoResumo.slice(0,paginaHistorico*historicoPorPagina);
 corpo.innerHTML=visiveis.length?visiveis.map(m=>{const tipo=normalizar(m.tipo_movimentacao)==='entrada'?'entrada':'saida';return `<tr><td data-label="Descrição"><div class="history-description">${selecaoRegistro(m)}<span>${escapar(m.descricao||"Sem descrição")} ${avisoRegistro(m)}</span></div></td><td data-label="Categoria">${escapar(m.categoria)}</td><td data-label="Pagamento">${escapar(m.forma_pagamento||'—')}</td><td data-label="Fonte">${escapar(m.fonte_pagamento||'—')}</td><td data-label="Data">${dataBR(m.data)}</td><td data-label="Tipo"><span class="type ${tipo}">${tipo==='entrada'?'Entrada':'Saída'}</span></td><td data-label="Valor" class="right"><span class="money ${tipo}">${tipo==='entrada'?'+':'−'} ${moeda(m.valor)}</span></td><td data-label="Ações">${acoesRegistro(m)}</td></tr>`}).join(''):'<tr><td colspan="8" class="empty">Nenhuma movimentação encontrada para o período selecionado.</td></tr>';
 mais.hidden=visiveis.length>=historicoResumo.length;
 const restantes=historicoResumo.length-visiveis.length;
 mais.textContent='Carregar mais '+Math.min(historicoPorPagina,restantes);
}
document.getElementById('historico-toggle').addEventListener('click',()=>{
 const botao=document.getElementById('historico-toggle'),aberto=botao.getAttribute('aria-expanded')!=='true';
 botao.setAttribute('aria-expanded',String(aberto));
 botao.querySelector('span').textContent=aberto?'Ocultar histórico':'Mostrar histórico';
 document.getElementById('historico-conteudo').hidden=!aberto;
 renderizarHistoricoResumo();
});
document.getElementById('historico-mais').addEventListener('click',()=>{paginaHistorico++;renderizarHistoricoResumo()});
document.getElementById('historico-quantidade').addEventListener('change',e=>{historicoPorPagina=Number(e.target.value);paginaHistorico=1;renderizarHistoricoResumo()});

/* Históricos independentes de crédito e investimentos. */
const historicosExtras=new Map();
for(const prefixo of ['c','i']){
 const toggle=document.getElementById(prefixo+'-historico-toggle'),conteudo=document.getElementById(prefixo+'-historico-conteudo'),mais=document.getElementById(prefixo+'-historico-mais'),quantidade=document.getElementById(prefixo+'-historico-quantidade'),corpo=document.getElementById(prefixo+'-movimentacoes');
 const estado={registros:[],pagina:1,quantidade:20,render:null,toggle,conteudo,mais,corpo};
 historicosExtras.set(prefixo,estado);
 toggle.addEventListener('click',()=>{
  const aberto=toggle.getAttribute('aria-expanded')!=='true';
  toggle.setAttribute('aria-expanded',String(aberto));toggle.querySelector('span').textContent=aberto?'Ocultar histórico':'Mostrar histórico';conteudo.hidden=!aberto;
  if(!aberto&&toggle.closest('.table-panel').querySelector('[data-bulk-toggle]').getAttribute('aria-pressed')==='true')cancelarExclusaoLote();
  renderizarHistoricoExtra(prefixo);
 });
 mais.addEventListener('click',()=>{estado.pagina++;renderizarHistoricoExtra(prefixo,true)});
 quantidade.addEventListener('change',()=>{estado.quantidade=Number(quantidade.value);estado.pagina=1;renderizarHistoricoExtra(prefixo)});
}
function atualizarHistoricoExtra(prefixo,registros,render){
 const estado=historicosExtras.get(prefixo);estado.registros=registros;estado.render=render;estado.pagina=1;renderizarHistoricoExtra(prefixo);
}
function renderizarHistoricoExtra(prefixo,preservar=false){
 const e=historicosExtras.get(prefixo);
 if(e.toggle.getAttribute('aria-expanded')!=='true'||!e.render){e.corpo.replaceChildren();e.mais.hidden=true;return}
 const selecionados=new Set(preservar?[...e.corpo.querySelectorAll('[data-bulk-id]:checked')].map(x=>x.dataset.bulkId):[]);
 const visiveis=e.registros.slice(0,e.pagina*e.quantidade);
 e.render(visiveis);
 for(const x of e.corpo.querySelectorAll('[data-bulk-id]'))x.checked=selecionados.has(x.dataset.bulkId);
 const restantes=e.registros.length-visiveis.length;e.mais.hidden=restantes<=0;e.mais.textContent='Carregar mais '+Math.min(e.quantidade,restantes);
 atualizarSelecaoLote(e.toggle.closest('.table-panel'));
}
function limparHistoricosExtras(){
 for(const e of historicosExtras.values()){e.registros=[];e.render=null;e.pagina=1;e.toggle.setAttribute('aria-expanded','false');e.toggle.querySelector('span').textContent='Mostrar histórico';e.conteudo.hidden=true;e.corpo.replaceChildren();e.mais.hidden=true}
}

function atualizar(){const filtrados=filtrarIntervalo(dados,anoEl.value,document.getElementById('inicio').value,document.getElementById('fim').value).filter(m=>(opcaoSelecionada('categoria',normalizar(m.categoria||'Não informada')))&&filtrarExtras(m,'')),resumo=calcularResumo(filtrados);
 for(const chave of ['entradas','saidas','credito','investimentos'])document.getElementById(chave).textContent=moeda(resumo[chave]);
 const historico=filtrarPendentes(filtrados,'');document.getElementById('contagem').textContent=`${historico.length} ${historico.length===1?'registro':'registros'}`;
 historicoResumo=historico;paginaHistorico=1;renderizarHistoricoResumo();
 renderizarGrafico(filtrados);renderizarBarrasResumo(filtrados);renderizarFluxoMensal(dados.filter(m=>opcaoSelecionada('categoria',normalizar(m.categoria||'Não informada'))&&filtrarExtras(m,'')),anoEl.value,document.getElementById('fim').value);renderizarPagamentos(filtrados);atualizarCredito(dados);atualizarInvestimentos(dados)}
async function carregarPainel(usuario,geracao=geracaoMfa){
 const vigente=()=>geracao===geracaoMfa&&!recuperandoSenha;
 if(!vigente())return;
 document.getElementById('user-email').textContent=usuario.email||'';
 document.getElementById('credit-user-email').textContent=usuario.email||'';
 document.getElementById('invest-user-email').textContent=usuario.email||'';
 definirUsuarioAssinatura(usuario,geracao);
 if(!await atualizarEstadoAssinatura({forcar:true})||!vigente())return;
 const registros=await buscarMovimentacoes(cliente);
 if(!vigente())return;
 dados=registros;
 await atualizarBackupMfa();if(!vigente())return;
 await carregarPreferenciasSaldo(usuario);if(!vigente())return;
 if(!await atualizarEstadoAssinatura({forcar:true})||!vigente())return;
 configurarAnos();atualizar();mostrarPainel();
 assinaturaBloqueioAtivo=false;if(assinaturaDialog.open)assinaturaDialog.close();
 if(document.documentElement.classList.contains('session-reload'))encerrarCarregamentoInicial();
 await solicitarSaldoAtual();
}
// A sessão criada pelo link de recuperação não deve abrir o painel nem iniciar o MFA.
const chaveRecuperacao='controle-financeiro:recuperacao';
let recuperandoSenha=/(?:[?#&])type=recovery(?:[&#]|$)/.test(location.href)||sessionStorage.getItem(chaveRecuperacao)==='1';
function marcarRecuperacao(){recuperandoSenha=true;sessionStorage.setItem(chaveRecuperacao,'1');}
function encerrarRecuperacao(){recuperandoSenha=false;sessionStorage.removeItem(chaveRecuperacao);resetMfaVerificado=false;resetMfaFator=null;limparUrlRecuperacao();}
const recoverScreen=document.getElementById('recover-screen'),resetScreen=document.getElementById('reset-screen');
function exibirTelaAuth(tela){limparAssinatura();invalidarFormularioMovimentacao();limparGraficoCategorias();renderizarPagamentos([]);if(!inicializandoSessao)encerrarCarregamentoInicial();loginScreen.hidden=true;dashboard.hidden=true;document.getElementById('first-password-screen').hidden=true;document.getElementById('mfa-screen').hidden=true;recoverScreen.hidden=tela!=='recover';resetScreen.hidden=tela!=='reset'}
let resetMfaVerificado=false,resetMfaFator=null;
async function prepararRecuperacao(){
 marcarRecuperacao();exibirTelaAuth('reset');
 const formMfa=document.getElementById('reset-mfa-form'),formSenha=document.getElementById('reset-form');
 const msg=document.getElementById('reset-mfa-message');
 msg.textContent='';formSenha.hidden=true;formMfa.hidden=true;document.getElementById('reset-factor-choice').hidden=true;resetMfaVerificado=false;resetMfaFator=null;
 try{
  const {data:nivel,error:erroNivel}=await cliente.auth.mfa.getAuthenticatorAssuranceLevel();
  if(erroNivel)throw erroNivel;
  const {data:fatores,error:erroFatores}=await cliente.auth.mfa.listFactors();
  if(erroFatores)throw erroFatores;
  const verificados=(fatores.totp||[]).filter(f=>f.status==='verified');
  if(!verificados.length)throw new Error('Nenhum autenticador verificado encontrado. Contate o administrador para recuperar o acesso.');
  if(nivel.currentLevel==='aal2'){resetMfaVerificado=true;formSenha.hidden=false;return}
  resetMfaFator=verificados[0].id;
  const escolha=document.getElementById('reset-factor-choice');
  const select=document.getElementById('reset-factor-select');
  escolha.hidden=verificados.length<2;
  select.replaceChildren(...verificados.map((f,i)=>new Option(nomeAutenticador(f,i,verificados),f.id)));
  select.onchange=()=>{resetMfaFator=select.value;};
  formMfa.hidden=false;document.getElementById('reset-mfa-code').focus();
 }catch(err){msg.textContent=err.message||'Não foi possível preparar a recuperação.';formMfa.hidden=false;document.getElementById('reset-mfa-submit').disabled=true}
}
document.getElementById('reset-mfa-form').addEventListener('submit',async e=>{
 e.preventDefault();if(!cliente||!recuperandoSenha||!resetMfaFator)return;
 const codigo=document.getElementById('reset-mfa-code').value.trim(),msg=document.getElementById('reset-mfa-message'),botao=document.getElementById('reset-mfa-submit');
 if(!/^\d{6}$/.test(codigo)){msg.textContent='Digite os 6 números do autenticador.';return}
 botao.disabled=true;msg.textContent='';
 try{
  const {error}=await cliente.auth.mfa.challengeAndVerify({factorId:resetMfaFator,code:codigo});
  if(error)throw error;
  const {data:nivel,error:erroNivel}=await cliente.auth.mfa.getAuthenticatorAssuranceLevel();
  if(erroNivel)throw erroNivel;
  if(nivel.currentLevel!=='aal2')throw new Error('Não foi possível confirmar a sessão MFA.');
  resetMfaVerificado=true;document.getElementById('reset-mfa-form').hidden=true;document.getElementById('reset-form').hidden=false;
  document.getElementById('reset-password').focus();
 }catch(err){msg.textContent=err.message||'Código inválido.'}
 finally{botao.disabled=false}
});
function limparUrlRecuperacao(){history.replaceState(null,'',location.pathname+location.search.replace(/([?&])type=recovery(&|$)/,'$1').replace(/[?&]$/,''))}
document.getElementById('toggle-login-password').addEventListener('click',()=>{
 const campo=document.getElementById('login-password'),botao=document.getElementById('toggle-login-password');
 const visivel=campo.type==='password';campo.type=visivel?'text':'password';
 botao.setAttribute('aria-pressed',String(visivel));botao.setAttribute('aria-label',visivel?'Ocultar senha':'Mostrar senha');botao.title=visivel?'Ocultar senha':'Mostrar senha';
});
document.getElementById('forgot-password').addEventListener('click',()=>{
 document.getElementById('recover-email').value=document.getElementById('login-email').value.trim();
 document.getElementById('recover-message').textContent='';document.getElementById('recover-message').classList.remove('success');
 exibirTelaAuth('recover');
});
document.getElementById('recover-back').addEventListener('click',mostrarLogin);
document.getElementById('reset-back').addEventListener('click',async()=>{
 if(cliente)await cliente.auth.signOut();
 encerrarRecuperacao();mostrarLogin();
});
document.getElementById('recover-form').addEventListener('submit',async e=>{
 e.preventDefault();if(!cliente)return;
 const email=document.getElementById('recover-email').value.trim(),botao=document.getElementById('recover-submit'),msg=document.getElementById('recover-message');
 botao.disabled=true;msg.textContent='';msg.classList.remove('success');
 try{
  const redirectTo=location.origin+location.pathname;
  const {error}=await cliente.auth.resetPasswordForEmail(email,{redirectTo});
  if(error)throw error;
  msg.textContent='Se o e-mail estiver cadastrado, você receberá um link para redefinir sua senha. Verifique também o spam.';
  msg.classList.add('success');
 }catch(err){msg.textContent='Não foi possível enviar o link. Tente novamente em instantes.'}
 finally{botao.disabled=false}
});
document.getElementById('reset-form').addEventListener('submit',async e=>{
 e.preventDefault();if(!cliente||!recuperandoSenha||!resetMfaVerificado)return;
 const senha=document.getElementById('reset-password').value,confirmacao=document.getElementById('reset-confirm').value;
 const msg=document.getElementById('reset-message'),botao=document.getElementById('reset-submit');
 msg.textContent='';msg.classList.remove('success');
 if(senha!==confirmacao){msg.textContent='As senhas não coincidem.';return}
 botao.disabled=true;
 try{
  const {error}=await cliente.auth.updateUser({password:senha});
  if(error)throw error;
  await cliente.auth.signOut();
  encerrarRecuperacao();mostrarLogin();
  aviso.textContent='Senha alterada com sucesso. Entre novamente e confirme seu autenticador.';
  document.getElementById('reset-form').reset();
 }catch(err){msg.textContent=err.message||'Não foi possível atualizar a senha.'}
 finally{botao.disabled=false}
});
async function iniciar(){
 try{
  if(!window.supabase || SUPABASE_PUBLISHABLE_KEY==='COLE_AQUI_SUA_CHAVE_PUBLICAVEL')throw new Error('Configuração indisponível.');
  cliente=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
  cliente.auth.onAuthStateChange((evento)=>{
   if(evento==='PASSWORD_RECOVERY'){marcarRecuperacao();if(!inicializandoSessao)setTimeout(()=>{void prepararRecuperacao()},0)}
   if(evento==='SIGNED_OUT'){encerrarRecuperacao();limparDadosMfa();if(!inicializandoSessao)mostrarLogin()}
  });
  const {data:{session},error}=await cliente.auth.getSession();
  if(error)throw error;
  if(recuperandoSenha){if(session?.user){await prepararRecuperacao()}else{encerrarRecuperacao();mostrarLogin()}}
  else if(session?.user){await exigirMfa(session.user)}
  else mostrarLogin();
  encerrarCarregamentoInicial();
 }catch(e){
  loginScreen.hidden=true;dashboard.hidden=true;
  for(const id of ['mfa-screen','recover-screen','reset-screen','first-password-screen'])document.getElementById(id).hidden=true;
  erroInicializacao();
 }finally{inicializandoSessao=false}
}
form.addEventListener('submit',async e=>{e.preventDefault();if(!cliente||inicializandoSessao||!telaSessao.hidden||loginScreen.hidden)return;aviso.textContent='';const botao=document.getElementById('login-button');botao.disabled=true;botao.textContent='Entrando...';try{const {data,error}=await cliente.auth.signInWithPassword({email:document.getElementById('login-email').value.trim(),password:document.getElementById('login-password').value});if(error)throw error;await exigirMfa(data.user)}catch(e){aviso.textContent=e.message==='Invalid login credentials'?'E-mail ou senha incorretos.':e.message}finally{botao.disabled=false;botao.textContent='Entrar'}});
document.getElementById('logout-button').addEventListener('click',async()=>{limparDadosMfa();if(cliente)await cliente.auth.signOut();dados=[];mostrarLogin()});
anoEl.addEventListener('change',()=>{ajustarAno('');atualizar()});for(const id of ['inicio','fim'])document.getElementById(id).addEventListener('change',()=>{sincronizarAno('',id);atualizar()});categoriaEl.addEventListener('change',atualizar);
iniciar();

function navegar(pagina){if(assinaturaUsuario&&!acessoAssinatura())return;cancelarExclusaoLote();if(!['resumo','credito','investimentos','configuracoes','planos','relatorios'].includes(pagina))pagina='resumo';if(pagina!=='configuracoes'){for(const id of ['fonte-feedback','pagamento-feedback','categoria-feedback']){const aviso=document.getElementById(id);if(aviso){aviso.textContent='';aviso.style.color='';}}}document.querySelectorAll('[data-view]').forEach(el=>{el.hidden=el.dataset.view!==pagina});document.querySelector('.audio-fab-container').hidden=!['resumo','credito','investimentos'].includes(pagina);document.querySelectorAll('[data-page]').forEach(el=>el.classList.toggle('active',el.dataset.page===pagina));if(pagina==='credito')atualizarCredito(dados);if(pagina==='investimentos')atualizarInvestimentos(dados);window.scrollTo(0,0)}
document.querySelectorAll('[data-page]').forEach(link=>link.addEventListener('click',e=>{e.preventDefault();const pagina=link.dataset.page;navegar(pagina);history.replaceState(null,'','#'+pagina)}));
document.querySelectorAll('[data-mobile-settings]').forEach(link=>link.addEventListener('click',e=>{e.preventDefault();navegar('configuracoes');history.replaceState(null,'','#configuracoes')}));
window.addEventListener('hashchange',()=>navegar(location.hash.slice(1)));
navegar(location.hash.slice(1));
document.querySelector('[data-go-settings]').addEventListener('click', e => { e.preventDefault(); if(salvandoMovimentacao)return; modal.close(); navegar('configuracoes'); history.replaceState(null,'','#configuracoes'); });

function montarSeletorMes(id){
 const el=document.getElementById(id),caixa=document.querySelector('[data-mes="'+id+'"]');if(!el||!caixa)return;
 caixa.querySelector('summary').textContent=el.selectedOptions[0]?.textContent||'Selecione o mês';
 caixa.querySelector('.month-options').innerHTML=[...el.options].map(o=>'<button type="button" class="month-option" data-month-value="'+escapar(o.value)+'" aria-pressed="'+(o.value===el.value)+'">'+escapar(o.textContent)+'</button>').join('');
}
for(const prefix of ['','credito-','invest-'])for(const campo of ['inicio','fim']){
 const id=prefix+campo,el=document.getElementById(id),caixa=document.querySelector('[data-mes="'+id+'"]');
 montarSeletorMes(id);el.addEventListener('change',()=>montarSeletorMes(id));
 caixa.addEventListener('click',e=>{const b=e.target.closest('[data-month-value]');if(!b)return;el.value=b.dataset.monthValue;el.dispatchEvent(new Event('change',{bubbles:true}));for(const outro of ['inicio','fim'])montarSeletorMes(prefix+outro);caixa.open=false});
}
function iniciarDatas(prefix){const mes=String(new Date().getMonth()+1).padStart(2,'0');document.getElementById(prefix+'inicio').value=mes;document.getElementById(prefix+'fim').value=mes;for(const campo of ['inicio','fim'])montarSeletorMes(prefix+campo)}
function ajustarAno(prefix){const ano=Number(document.getElementById(prefix+'ano').value),hoje=new Date(),mes=ano===hoje.getFullYear()?hoje.getMonth()+1:12;document.getElementById(prefix+'inicio').value=String(mes).padStart(2,'0');document.getElementById(prefix+'fim').value=String(mes).padStart(2,'0');for(const campo of ['inicio','fim'])montarSeletorMes(prefix+campo)}
function sincronizarAno(prefix,id){const ini=document.getElementById(prefix+'inicio'),fim=document.getElementById(prefix+'fim');if(ini.value>fim.value){if(id==='inicio')fim.value=ini.value;else ini.value=fim.value}for(const campo of ['inicio','fim'])montarSeletorMes(prefix+campo)}

function abrirFormulario(id=null){
 if(salvandoMovimentacao||dashboard.hidden||!acessoAssinatura())return;
 if(!id&&!permitirRecursoAssinatura('movimentacoes'))return;
 editingId=id;identificadorFormulario=id?null:crypto.randomUUID();formEntry.reset();document.getElementById('entry-error').textContent='';document.getElementById('entry-title').textContent=id?'Editar movimentação':'Nova movimentação';
 const m=dados.find(r=>String(r.id)===String(id)),originais=m?.vinculosOriginais||{};
 formEntry.elements.namedItem('tipo_movimentacao').value=m?.tipo_movimentacao||'saida';
 for(const k of ['descricao','valor'])formEntry.elements.namedItem(k).value=m?.[k]??'';
 configurarCategoriaFormulario(originais.categoria||'');
 formEntry.elements.namedItem('data').value=m?.data||new Date().toLocaleDateString('en-CA');
 configurarPagamentosFormulario(originais.forma_pagamento||'');configurarFontesFormulario(originais.fonte_pagamento||'');
 formEntry.elements.namedItem('categoria').required=!id;formEntry.elements.namedItem('forma_pagamento').required=!id;
 modal.showModal();
}
document.querySelectorAll('[data-add]').forEach(b=>b.addEventListener('click',()=>abrirFormulario()));
document.getElementById('entry-close').onclick=()=>{if(!salvandoMovimentacao)modal.close()};document.getElementById('entry-cancel').onclick=()=>{if(!salvandoMovimentacao)modal.close()};
modal.addEventListener('cancel',e=>{if(salvandoMovimentacao)e.preventDefault()});
function atualizarSelecaoLote(painel){const ativo=painel.querySelector('[data-bulk-toggle]').getAttribute('aria-pressed')==='true';painel.querySelectorAll('[data-bulk-choice]').forEach(el=>{el.hidden=!ativo;if(!ativo)el.querySelector('input').checked=false});const n=painel.querySelectorAll('[data-bulk-id]:checked').length;const b=painel.querySelector('[data-bulk-confirm]');b.hidden=!ativo;b.disabled=!n||bulkBusy;b.textContent='Excluir registros selecionados ('+n+')';}
function cancelarExclusaoLote(){bulkGeneration++;deletingIds=[];document.querySelectorAll('[data-bulk-toggle]').forEach(b=>{b.setAttribute('aria-pressed','false');atualizarSelecaoLote(b.closest('.table-panel'))});const d=document.getElementById('delete-dialog');if(d.open)d.close();}
for(const b of document.querySelectorAll('[data-bulk-toggle]')){const painel=b.closest('.table-panel');b.onclick=()=>{if(bulkBusy)return;const ativo=b.getAttribute('aria-pressed')==='true';cancelarExclusaoLote();if(!ativo){b.setAttribute('aria-pressed','true');const toggle=painel.querySelector('.history-toggle');if(toggle&&toggle.getAttribute('aria-expanded')!=='true')toggle.click();atualizarSelecaoLote(painel)}};painel.addEventListener('change',e=>{if(e.target.matches('[data-bulk-id]'))atualizarSelecaoLote(painel)});new MutationObserver(()=>atualizarSelecaoLote(painel)).observe(painel.querySelector('tbody'),{childList:true});painel.querySelector('[data-bulk-confirm]').onclick=()=>{if(bulkBusy)return;deletingIds=[...new Set([...painel.querySelectorAll('[data-bulk-id]:checked')].map(el=>el.dataset.bulkId))];if(!deletingIds.length)return;document.getElementById('delete-description').textContent='Excluir '+deletingIds.length+' movimentação(ões) selecionada(s)?';document.getElementById('delete-error').textContent='';document.getElementById('delete-dialog').showModal()}}
document.addEventListener('click',e=>{const edit=e.target.closest('[data-edit]');if(edit)abrirFormulario(edit.dataset.edit)});
document.getElementById('delete-cancel').onclick=()=>{deletingIds=[];document.getElementById('delete-dialog').close()};
document.getElementById('delete-dialog').addEventListener('cancel',e=>{if(bulkBusy)e.preventDefault();else deletingIds=[]});
async function recarregar(geracao=geracaoMfa){
 const vigente=()=>geracao===geracaoMfa&&!dashboard.hidden&&!recuperandoSenha&&acessoAssinatura();
 if(!vigente()||!await atualizarEstadoAssinatura({forcar:true})||!vigente())return false;
 const registros=await buscarMovimentacoes(cliente);
 if(!vigente())return false;
 dados=registros;configurarCategorias();configurarFiltrosExtras();atualizar();atualizarCredito(dados);atualizarInvestimentos(dados);return true;
}
async function salvarMovimentacaoManual(e){
 e.preventDefault();
 if(salvandoMovimentacao||!modal.open||dashboard.hidden||!acessoAssinatura())return;
 const save=document.getElementById('entry-save'),erroForm=document.getElementById('entry-error');
 const cancelar=document.getElementById('entry-cancel'),fechar=document.getElementById('entry-close');
 const geracao=geracaoMfa,id=editingId;
 const vigente=()=>geracao===geracaoMfa&&!dashboard.hidden&&!recuperandoSenha;
 let tentativa=false,gravada=false;
 salvandoMovimentacao=true;save.disabled=cancelar.disabled=fechar.disabled=true;
 erroForm.textContent='';
 try{
  const payload={};
  for(const k of ['tipo_movimentacao','descricao','valor','categoria','forma_pagamento','fonte_pagamento','data'])payload[k]=formEntry.elements.namedItem(k).value.trim();
  payload.categoria=document.getElementById('categoria-nova').hidden?formEntry.elements.namedItem('categoria').value.trim():document.getElementById('categoria-nova').value.trim();
  if((!id&&!payload.categoria)||payload.categoria.length>100)throw new Error('Informe uma categoria com até 100 caracteres.');
  payload.fonte_pagamento=payload.fonte_pagamento||null;payload.valor=Number(payload.valor);
  if(!Number.isFinite(payload.valor)||payload.valor<0)throw new Error('Valor inválido.');
  const {data:{user},error:authError}=await cliente.auth.getUser();
  if(!vigente())return;
  if(authError||!user)throw new Error('Sessão expirada. Entre novamente.');
  let query;
  if(id){
   // Não reescrever vínculos históricos bloqueados com a capitalização exibida na tela.
   const anterior=dados.find(r=>String(r.id)===String(id))?.vinculosOriginais;
   if(!anterior)throw new Error('Movimentação não encontrada.');
   for(const k of ['categoria','forma_pagamento','fonte_pagamento'])if(String(payload[k]??'')===String(anterior[k]??'').trim())delete payload[k];
   query=cliente.from('movimentacoes').update(payload).eq('id',id).eq('user_id',user.id).select('id');
  }else{
   if(!disponivelAssinatura('movimentacoes')){avisarLimiteAssinatura('movimentacoes');return}
   query=cliente.from('movimentacoes').insert({...payload,user_id:user.id,identificador_operacao:identificadorFormulario}).select('id');
  }
  tentativa=true;
  const {data:salvos,error}=await query;
  if(error)throw error;
  if(!salvos?.length)throw new Error('Registro não encontrado ou sem permissão.');
  gravada=true;
  if(!vigente())return;
  modal.close();
  await recarregar(geracao);
  if(!id&&vigente()&&acessoAssinatura())mostrarFeedbackMovimentacao('sucesso',geracao);
 }catch(err){
  if(!vigente())return;
  if(gravada){
   if(modal.open)modal.close();
   mostrarFeedbackMovimentacao('atualizacao',geracao);
  }else{
   erroForm.textContent=err.message||'Não foi possível salvar a movimentação.';
   if(tentativa){await atualizarEstadoAssinatura({forcar:true});if(vigente()&&!id){if(!disponivelAssinatura('movimentacoes'))avisarLimiteAssinatura('movimentacoes');else if(!disponivelAssinatura('categorias')&&/categoria/i.test(err.message||''))avisarLimiteAssinatura('categorias');else mostrarFeedbackMovimentacao('erro',geracao)}}
  }
 }finally{
  salvandoMovimentacao=false;save.disabled=cancelar.disabled=fechar.disabled=false;
 }
}
formEntry.addEventListener('submit',salvarMovimentacaoManual);
document.getElementById('delete-confirm').onclick=async()=>{if(bulkBusy||!deletingIds.length||!acessoAssinatura())return;const ids=[...deletingIds],geracao=bulkGeneration,b=document.getElementById('delete-confirm'),cancel=document.getElementById('delete-cancel');bulkBusy=true;b.disabled=cancel.disabled=true;try{const {data:{user},error:authError}=await cliente.auth.getUser();if(authError||!user||geracao!==bulkGeneration)throw new Error('Sessão expirada.');const {data:removidos,error}=await cliente.from('movimentacoes').delete().in('id',ids).eq('user_id',user.id).select('id');if(error)throw error;const n=removidos?.length||0;deletingIds=[];if(geracao!==bulkGeneration)return;await recarregar();if(geracao!==bulkGeneration||!acessoAssinatura())return;if(n!==ids.length){document.getElementById('delete-error').textContent=n+' de '+ids.length+' registros excluídos. Confira o histórico antes de tentar novamente.';return}cancelarExclusaoLote()}catch(e){if(geracao===bulkGeneration)document.getElementById('delete-error').textContent=e.message}finally{bulkBusy=false;b.disabled=cancel.disabled=false;document.querySelectorAll('[data-bulk-toggle]').forEach(el=>atualizarSelecaoLote(el.closest('.table-panel')))}};

function configurarFiltrosExtras(){
 for(const prefix of ['','credito-','invest-']){
  for(const [campo,atributo] of [['pagamento','forma_pagamento'],['fonte','fonte_pagamento']]){
   const el=document.getElementById(prefix+campo),anteriores=valoresSelecionados(prefix+campo);
   const valores=new Map();
   for(const m of dados){
    const valor=(m[atributo]||(campo==='pagamento'?'Não informada':'')).trim(),chave=normalizar(valor);
    if(valor&&!valores.has('valor:'+chave))valores.set('valor:'+chave,valor);
   }
   if(campo==='fonte')valores.set('sistema:sem_fonte','Sem fonte informada');
   const opcoes=[...valores.entries()].sort((a,b)=>a[1].localeCompare(b[1],'pt-BR'));
   el.innerHTML='<option value="sistema:todas">Todas as '+(campo==='fonte'?'fontes':'formas')+'</option>'+opcoes.map(([k,v])=>'<option value="'+escapar(k)+'">'+escapar(v)+'</option>').join('');
   for(const o of el.options)o.selected=anteriores.includes(o.value);
   montarMultiFiltro(prefix+campo);
  }
 }
}
function filtrarExtras(m,prefix){
 return opcaoSelecionada(prefix+'tipo',normalizar(m.tipo_movimentacao))
  &&opcaoSelecionada(prefix+'pagamento',normalizar(m.forma_pagamento||'Não informada'))
  &&opcaoSelecionada(prefix+'fonte',normalizar(m.fonte_pagamento||''),!normalizar(m.fonte_pagamento||''));
}
for(const prefix of ['','credito-','invest-']){const controls=document.getElementById(prefix+'filter-controls'),botao=document.querySelector('[aria-controls="'+controls.id+'"]');botao.addEventListener('click',()=>{const aberto=botao.getAttribute('aria-expanded')==='true';botao.setAttribute('aria-expanded',String(!aberto));botao.setAttribute('aria-label',aberto?'Mostrar filtros':'Ocultar filtros');botao.title=aberto?'Mostrar filtros':'Ocultar filtros';controls.hidden=aberto});for(const campo of ['tipo','pagamento','fonte'])montarMultiFiltro(prefix+campo)}

// Valores ativos para novas movimentações. Em edição, o vínculo histórico permanece selecionável
// somente no próprio registro, com seu valor original (inclusive quando bloqueado).
function preencherVinculoFormulario(campo,ativos,atual='',rotulo){
 const el=formEntry.elements.namedItem(campo);
 const opcoes=new Map(ativos.map(v=>[normalizar(v),{valor:v,nome:v}]));
 if(atual){
  const chave=normalizar(atual),existe=opcoes.get(chave);
  opcoes.set(chave,{valor:atual,nome:existe?.nome||atual+(editingId?' (histórico)':'')});
 }
 el.replaceChildren(new Option(rotulo,''));
 for(const o of [...opcoes.values()].sort((a,b)=>a.nome.localeCompare(b.nome,'pt-BR')))el.append(new Option(o.nome,o.valor));
 el.value=atual;
}
function configurarCategoriaFormulario(atual=''){
 const select=formEntry.elements.namedItem('categoria');
 preencherVinculoFormulario('categoria',categoriasPersonalizadas.filter(c=>c.ativo).map(c=>c.nome),atual,'Selecione uma categoria');
 const entrada=document.getElementById('categoria-nova');entrada.hidden=true;entrada.value='';entrada.required=false;
 select.hidden=false;select.required=!editingId;const botao=document.getElementById('categoria-alternar');botao.textContent='+';botao.setAttribute('aria-label','Criar nova categoria');
}
document.getElementById('categoria-alternar').addEventListener('click',()=>{
 const select=formEntry.elements.namedItem('categoria'),input=document.getElementById('categoria-nova'),novo=input.hidden;
 if(novo&&!permitirRecursoAssinatura('categorias'))return;
 input.hidden=!novo;select.hidden=novo;select.required=!novo&&!editingId;input.required=novo;
 if(novo){input.value='';input.focus()}else input.value='';
 const b=document.getElementById('categoria-alternar');b.textContent=novo?'↩':'+';b.setAttribute('aria-label',novo?'Selecionar categoria existente':'Criar nova categoria');
});
function configurarPagamentosFormulario(atual=''){
 preencherVinculoFormulario('forma_pagamento',nomesPagamentos(),atual,'Selecione a forma de pagamento');
}
function configurarFontesFormulario(atual=''){
 preencherVinculoFormulario('fonte_pagamento',fontesPersonalizadas.filter(f=>f.ativo).map(f=>f.nome),atual,'Sem fonte informada');
}
for(const [prefix,view] of [['','resumo'],['credito-','credito'],['invest-','investimentos']]){const botao=document.querySelector('[data-view="'+view+'"] [data-warning]');botao.dataset.prefix=prefix;botao.addEventListener('click',()=>{const ativo=botao.getAttribute('aria-pressed')==='true';botao.setAttribute('aria-pressed',String(!ativo));if(prefix==='credito-')atualizarCredito(dados);else if(prefix==='invest-')atualizarInvestimentos(dados);else atualizar()})}
/* Ranking de valores por forma de pagamento: a maior barra representa o maior valor. */
function calcularRankingPagamentos(registros){
 const grupos=new Map();
 for(const m of registros){
  if(normalizar(m.tipo_movimentacao)!=='saida')continue;
  const nome=String(m.forma_pagamento||'').trim()||'Não informada',chave=normalizar(nome);
  if(!grupos.has(chave))grupos.set(chave,{nome,chave,valor:0});
  grupos.get(chave).valor+=Number(m.valor)||0;
 }
 const itens=[...grupos.values()].sort((a,b)=>b.valor-a.valor);
 const total=itens.reduce((s,g)=>s+g.valor,0),maior=Math.max(0,itens[0]?.valor||0);
 return {itens,total,maior,principais:itens.slice(0,5),outras:itens.slice(5)};
}
function larguraRankingPagamento(valor,maior){return maior>0?Math.max(0,Math.min(100,valor/maior*100)):0}
function linhaRankingPagamento(g,total,maior){
 const item=document.createElement('div'),linha=document.createElement('div'),nome=document.createElement('span'),valor=document.createElement('strong'),pct=document.createElement('span'),trilho=document.createElement('div'),barra=document.createElement('div');
 item.className='payment-ranking-item';linha.className='payment-ranking-row';
 nome.className='categoria-nome';nome.textContent=g.nome;
 valor.className='categoria-valor';valor.textContent=moeda(g.valor);
 pct.className='categoria-percentual';pct.textContent=percentualCategoria(g.valor,total);
 linha.append(nome,valor,pct);
 trilho.className='payment-ranking-track';trilho.setAttribute('aria-hidden','true');
 barra.className='payment-ranking-bar';
 barra.style.width=larguraRankingPagamento(g.valor,maior)+'%';
 barra.style.backgroundColor=coresGraficoPagamentos[indiceCorPagamento(g.chave)];
 trilho.append(barra);item.append(linha,trilho);return item;
}
function renderizarPagamentos(registros){
 const r=calcularRankingPagamentos(registros);
 const legenda=document.getElementById('payment-legend'),outras=document.getElementById('payment-outras'),lista=document.getElementById('payment-outras-lista');
 document.getElementById('payment-total').textContent=moeda(r.total);
 legenda.replaceChildren();lista.replaceChildren();outras.open=false;outras.hidden=!r.outras.length;
 for(const g of r.principais)legenda.append(linhaRankingPagamento(g,r.total,r.maior));
 for(const g of r.outras)lista.append(linhaRankingPagamento(g,r.total,r.maior));
 const restante=r.outras.reduce((s,g)=>s+g.valor,0);
 document.getElementById('payment-outras-info').textContent=r.outras.length+(r.outras.length===1?' forma':' formas')+' · '+percentualCategoria(restante,r.total)+' do total';
 document.getElementById('payment-outras-total').textContent=moeda(restante);
 if(!r.itens.length){const msg=document.createElement('span');msg.className='csp-texto-muted';msg.textContent='Nenhuma saída no período.';legenda.append(msg);}
}

// Limpar filtros da seção ativa e restaurar o mês atual.
for(const prefix of ['','credito-','invest-']){
 const limpar=document.querySelector('[data-view="'+(prefix==='credito-'?'credito':prefix==='invest-'?'investimentos':'resumo')+'"] [data-clear-filters]');
 limpar.addEventListener('click',()=>{
  document.getElementById(prefix+'ano').value=String(new Date().getFullYear());
  iniciarDatas(prefix);
  for(const campo of ['categoria','tipo','pagamento','fonte']){const el=document.getElementById(prefix+campo);if(el){Array.from(el.options).forEach(o=>o.selected=false);montarMultiFiltro(prefix+campo)}}
  if(prefix==='credito-')atualizarCredito(dados);
  else if(prefix==='invest-')atualizarInvestimentos(dados);
  else atualizar();
 });
}

function valoresSelecionados(id){const el=document.getElementById(id);return el?[...el.selectedOptions].map(o=>o.value).filter(v=>v!=='sistema:todas'):[]}
function opcaoSelecionada(id,valor,semFonte=false){const selecionados=valoresSelecionados(id);return !selecionados.length||selecionados.includes(semFonte?'sistema:sem_fonte':'valor:'+valor)}
function atualizarFiltroPorId(id){if(id.startsWith('credito-'))atualizarCredito(dados);else if(id.startsWith('invest-'))atualizarInvestimentos(dados);else atualizar()}
function montarMultiFiltro(id){
 const el=document.getElementById(id),caixa=document.querySelector('[data-multi="'+id+'"]');if(!el||!caixa)return;
 const atuais=valoresSelecionados(id),opcoes=[...el.options].filter(o=>o.value!=='sistema:todas'),todos=opcoes.length>0&&atuais.length===opcoes.length;
 caixa.querySelector('.multi-options').innerHTML='<label class="multi-all"><input type="checkbox" data-select-all '+(todos?'checked':'')+'><span>Marcar/desmarcar todos</span></label>'+opcoes.map(o=>'<label><input type="checkbox" value="'+escapar(o.value)+'" '+(atuais.includes(o.value)?'checked':'')+'><span>'+escapar(o.textContent)+'</span></label>').join('');
 caixa.querySelector('summary').textContent=atuais.length?(todos?'Todas as opções':atuais.length===1?(opcoes.find(o=>o.value===atuais[0])?.textContent||'1 selecionado'):atuais.length+' selecionados'):'Todas as opções';
}
for(const caixa of document.querySelectorAll('[data-multi]')){
 caixa.addEventListener('change',e=>{
  if(!e.target.matches('input[type="checkbox"]'))return;
  const id=caixa.dataset.multi,el=document.getElementById(id);
  if(e.target.matches('[data-select-all]')){for(const o of el.options)o.selected=o.value!=='sistema:todas'&&e.target.checked}
  else{const valores=[...caixa.querySelectorAll('input:checked:not([data-select-all])')].map(i=>i.value);for(const o of el.options)o.selected=valores.includes(o.value)}
  montarMultiFiltro(id);atualizarFiltroPorId(id);
 });
}
document.addEventListener('click',e=>{for(const caixa of document.querySelectorAll('[data-multi][open]'))if(!caixa.contains(e.target))caixa.open=false});
