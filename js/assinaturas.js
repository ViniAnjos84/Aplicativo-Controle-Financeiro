/* Assinaturas: a interface consulta o banco; não confirma pagamentos nem define franquias. */
const assinaturaEl=id=>document.getElementById(id);
const assinaturaDialog=assinaturaEl('assinatura-bloqueio');
const assinaturaLimiteDialog=assinaturaEl('assinatura-limite-dialog');
const gruposAssinatura=[
 {chave:'categorias',parametro:'p_categorias',nome:'Categorias'},
 {chave:'formas_adicionais',parametro:'p_formas',nome:'Formas de pagamento adicionais'},
 {chave:'fontes',parametro:'p_fontes',nome:'Fontes de pagamento'}
];
const nomesRecursosAssinatura={audios:'Áudios',movimentacoes:'Movimentações',categorias:'Categorias',formas_adicionais:'Formas de pagamento adicionais',fontes:'Fontes de pagamento'};
let assinaturaEstado=null,assinaturaUsuario=null,assinaturaConsulta=null,assinaturaVersao=0,assinaturaOcupada=false;
let assinaturaTimer=null,assinaturaBloqueioAtivo=false;

function assinaturaElemento(tag,classe,texto){
 const el=document.createElement(tag);
 if(classe)el.className=classe;
 if(texto!==undefined)el.textContent=texto;
 return el;
}
function assinaturaBotao(texto,classe,acao,desabilitado=false){
 const b=assinaturaElemento('button',classe,texto);b.type='button';b.disabled=desabilitado;
 if(acao)b.addEventListener('click',acao);
 return b;
}
function dataAssinatura(valor){
 if(!valor)return '—';
 return new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'America/Sao_Paulo'}).format(new Date(valor));
}
function dataHoraAssinatura(valor){
 if(!valor)return '—';
 return new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(new Date(valor));
}
function dinheiroAssinatura(centavos){
 return (centavos/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
}
function descreverLimitePlano(limite,recurso,singular=recurso,mensal=false){
 if(limite===null)return recurso[0].toUpperCase()+recurso.slice(1)+' sem limite';
 return (mensal?'':'Até ')+limite+' '+(limite===1?singular:recurso)+(mensal?' por mês':'');
}
function assinaturaAtual(){return assinaturaEstado?.contrato||null}
function acessoAssinatura(){return assinaturaEstado?.franquias?.acesso_operacional===true&&assinaturaUsuario?.geracao===geracaoMfa&&!recuperandoSenha}
function disponivelAssinatura(recurso){
 const r=assinaturaEstado?.franquias?.[recurso];
 if(!r)return false;
 if(r.limite===null)return true;
 return recurso==='audios'||recurso==='movimentacoes'?r.disponiveis>0:r.ativas<r.limite;
}
function irParaPlanos(){
 if(assinaturaLimiteDialog.open)assinaturaLimiteDialog.close();
 if(!acessoAssinatura()||dashboard.hidden)return;
 navegar('planos');history.replaceState(null,'','#planos');
}
function mensagemLimiteAssinatura(estado,recurso){
 const r=estado?.franquias?.[recurso],c=estado?.contrato;
 const nome=nomesRecursosAssinatura[recurso].toLowerCase();
 if(recurso==='audios'||recurso==='movimentacoes'){
  const quantidade=r?.limite===1?(recurso==='audios'?'1 áudio':'1 movimentação'):r?.limite+' '+nome;
  const inicio=r?.limite==null?'Você atingiu o limite de '+nome+' do seu plano.':'Você atingiu o limite de '+quantidade+' do seu plano.';
  const proximo=c?.cortesia?(c.fim_cortesia&&new Date(c.fim_cortesia)<=new Date(estado.franquias.fim_ciclo)?' A cortesia termina em '+dataHoraAssinatura(c.fim_cortesia)+'.':' Aguarde a renovação mensal dos limites, sem cobrança.')
   :c?.status==='tolerancia'?' Aguarde a confirmação do pagamento ou consulte os planos.'
   :c?.tipo_ciclo==='calendario'?' Seus limites são renovados no dia 1 de cada mês. Você também pode consultar os outros planos.'
   :c?.cancelamento_agendado_em||c?.plano_agendado_id?' Aguarde a mudança de plano ou consulte os outros planos.'
   :' Aguarde a próxima renovação da assinatura ou consulte os outros planos.';
  return inicio+proximo;
 }
 return 'Você atingiu o limite de '+nome+' ('+(r?.limite??'—')+'). Exclua um cadastro ativo para liberar uma vaga ou consulte os outros planos.';
}
function avisarLimiteAssinatura(recurso){
 assinaturaEl('assinatura-limite-texto').textContent=mensagemLimiteAssinatura(assinaturaEstado,recurso);
 if(!assinaturaLimiteDialog.open)assinaturaLimiteDialog.showModal();
}
function permitirRecursoAssinatura(recurso){
 if(!acessoAssinatura()||dashboard.hidden)return false;
 if(disponivelAssinatura(recurso))return true;
 avisarLimiteAssinatura(recurso);return false;
}
function limparAssinatura(){
 cancelarDialogoApp();
 assinaturaVersao++;assinaturaBloqueioAtivo=false;assinaturaEstado=null;assinaturaUsuario=null;assinaturaConsulta=null;assinaturaOcupada=false;
 clearTimeout(assinaturaTimer);assinaturaTimer=null;
 if(assinaturaDialog.open)assinaturaDialog.close();
 if(assinaturaLimiteDialog.open)assinaturaLimiteDialog.close();
 for(const id of ['plano-uso-grid','planos-grid','plano-gestao-acoes','assinatura-regularizar-grupos','lista-categorias','lista-pagamentos','lista-fontes'])assinaturaEl(id).replaceChildren();
 for(const id of ['plano-atual-nome','plano-atual-ciclo','plano-atual-aviso','plano-feedback','plano-uso-periodo','plano-uso-nota','plano-gestao-texto','assinatura-bloqueio-erro','assinatura-bloqueio-texto','relatorios-mensagem','categorias-contagem','formas-contagem','fontes-contagem','categorias-limite','formas-limite','fontes-limite'])assinaturaEl(id).textContent='';
 for(const el of document.querySelectorAll('.plano-topo'))el.textContent='✦ Plano';
 assinaturaEl('plano-atual-tag').textContent='Verificando…';
 assinaturaEl('plano-gestao').hidden=true;assinaturaEl('plano-atual-aviso').hidden=true;assinaturaEl('plano-atual-ciclo').hidden=true;
 pagamentosPersonalizados=[];fontesPersonalizadas=[];categoriasPersonalizadas=[];operacaoCadastro=null;
}
function definirUsuarioAssinatura(usuario,geracao){
 if(!assinaturaUsuario||assinaturaUsuario.id!==usuario.id||assinaturaUsuario.geracao!==geracao){
  limparAssinatura();assinaturaUsuario={...usuario,geracao};
 }
}
async function respostaAssinatura(consulta){
 const {data,error}=await consulta;if(error)throw error;return data;
}
function estadoAssinaturaValido(f,a,catalogo,contrato,id){
 return f&&a&&contrato&&Array.isArray(catalogo)&&a.assinatura_id===id&&contrato.id===id
  &&f.plano_id===contrato.plano_id&&a.plano_id===contrato.plano_id&&f.status===contrato.status
  &&typeof f.acesso_operacional==='boolean'&&typeof a.precisa_adequacao==='boolean'
  &&f.precisa_adequacao===a.precisa_adequacao
  &&gruposAssinatura.every(g=>Array.isArray(a[g.chave]?.cadastros)&&Number.isInteger(a[g.chave].ativas))
  &&Object.keys(nomesRecursosAssinatura).every(k=>f[k]&&(f[k].limite===null||Number.isInteger(f[k].limite)));
}
async function consultarEstadoAssinatura(){
 // A sincronização deve persistir antes de consultar franquias ou dados financeiros.
 for(let i=0;i<2;i++){
  const id=await respostaAssinatura(cliente.rpc('sincronizar_assinatura'));
  if(typeof id!=='string'||!id)throw new Error('Assinatura não encontrada.');
  const [franquias,adequacao,contrato,catalogo]=await Promise.all([
   respostaAssinatura(cliente.rpc('consultar_franquias')),
   respostaAssinatura(cliente.rpc('consultar_adequacao')),
   respostaAssinatura(cliente.from('assinaturas').select('id,plano_id,status,tipo_ciclo,valor_contratado_centavos,limite_audios,limite_movimentacoes,limite_formas_adicionais,limite_fontes,limite_categorias,duracao_max_audio_segundos,acesso_relatorios,tipo_suporte,cancelamento_agendado_em,plano_agendado_id,fim_tolerancia,cortesia,fim_cortesia').eq('id',id).is('encerrada_em',null).single()),
   respostaAssinatura(cliente.from('planos').select('id,codigo,nome,versao,vigente,valor_centavos,limite_audios,limite_movimentacoes,limite_formas_adicionais,limite_fontes,limite_categorias,duracao_max_audio_segundos,acesso_relatorios,tipo_suporte'))
  ]);
  const plano=catalogo?.find(p=>p.id===contrato?.plano_id);
  if(plano&&estadoAssinaturaValido(franquias,adequacao,catalogo,contrato,id))return {franquias,adequacao,contrato,plano,catalogo};
 }
 throw new Error('A assinatura foi alterada durante a consulta.');
}
function suspenderPainelAssinatura(){
 cancelarDialogoApp();
 dashboard.hidden=true;loginScreen.hidden=true;
 invalidarFormularioMovimentacao();cancelarExclusaoLote();limparSaldos();
 limparGraficoCategorias();limparGraficoFrequenciaPagamentos();limparHistoricosExtras();
 dados=[];historicoResumo=[];
 for(const el of document.querySelectorAll('dialog[open]'))if(el!==assinaturaDialog)el.close();
}
function atualizarBotaoRegularizacao(){
 let valido=true;
 for(const field of assinaturaEl('assinatura-regularizar-grupos').querySelectorAll('fieldset')){
  const n=field.querySelectorAll('input:checked').length,limite=Number(field.dataset.limite);
  field.querySelector('[data-selecao-contagem]').textContent=n+' de '+limite+' selecionados'+(n===limite?(limite>0?' · Limite atingido. Desmarque uma opção para trocar.':' · Nenhuma opção disponível neste plano.'):'');
  field.dataset.limiteCompleto=String(n===limite);
  for(const input of field.querySelectorAll('input'))input.disabled=assinaturaOcupada||(!input.checked&&n>=limite);
  valido=valido&&n===limite;
 }
 assinaturaEl('assinatura-regularizar').disabled=assinaturaOcupada||!valido;
 assinaturaEl('assinatura-tentar').disabled=assinaturaOcupada;
 assinaturaEl('assinatura-sair').disabled=assinaturaOcupada;
}
function mostrarBloqueioAssinatura(estado=null){
 assinaturaBloqueioAtivo=true;
 clearTimeout(assinaturaTimer);assinaturaTimer=null;
 suspenderPainelAssinatura();
 const pendente=estado?.adequacao?.precisa_adequacao===true&&estado.franquias.ciclo_valido===true;
 assinaturaEl('assinatura-bloqueio-titulo').textContent=pendente?'Regularize seus cadastros':'Verificação da assinatura';
 assinaturaEl('assinatura-bloqueio-texto').textContent=pendente
  ?'Seu plano '+estado.plano.nome+' permite menos cadastros ativos. Escolha exatamente quais deseja manter. Os demais ficarão bloqueados para novos registros; suas movimentações anteriores serão preservadas.'
  :'Não foi possível verificar seu plano e seus limites de uso. Toque em Atualizar para tentar novamente. Seus dados serão exibidos após a verificação.';
 assinaturaEl('assinatura-bloqueio-erro').textContent='';
 const host=assinaturaEl('assinatura-regularizar-grupos');host.replaceChildren();
 assinaturaEl('assinatura-regularizar').hidden=!pendente;
 if(pendente){
  for(const g of gruposAssinatura){
   const recurso=estado.adequacao[g.chave];
   if(recurso.limite===null||recurso.ativas<=recurso.limite)continue;
   const field=assinaturaElemento('fieldset','assinatura-regularizar-grupo');field.dataset.grupo=g.chave;field.dataset.limite=String(recurso.limite);
   field.append(assinaturaElemento('legend','',g.nome));
   const texto=assinaturaElemento('p','','');texto.dataset.selecaoContagem='';texto.setAttribute('aria-live','polite');field.append(texto);
   const opcoes=assinaturaElemento('div','assinatura-regularizar-lista');
   for(const cadastro of recurso.cadastros.filter(c=>c.ativo)){
    const label=assinaturaElemento('label','assinatura-regularizar-opcao');
    const input=document.createElement('input');input.type='checkbox';input.value=String(cadastro.id);
    input.addEventListener('change',atualizarBotaoRegularizacao);
    label.append(input,assinaturaElemento('span','',cadastro.nome));opcoes.append(label);
   }
   field.append(opcoes);host.append(field);
  }
 }
 atualizarBotaoRegularizacao();
 if(!assinaturaDialog.open)assinaturaDialog.showModal();
}
function agendarConsultaAssinatura(){
 clearTimeout(assinaturaTimer);
 if(!acessoAssinatura())return;
 const f=assinaturaEstado.franquias,c=assinaturaEstado.contrato;
 const fim=Math.min(new Date(c.status==='tolerancia'?c.fim_tolerancia:f.fim_ciclo).getTime(),c.cortesia&&c.fim_cortesia?new Date(c.fim_cortesia).getTime():Infinity);
 const atraso=Math.max(1000,Math.min(60000,fim-Date.now()+100));
 assinaturaTimer=setTimeout(()=>{if(!dashboard.hidden&&!document.hidden)void atualizarEstadoAssinatura();},atraso);
}
async function atualizarEstadoAssinatura({forcar=false}={}){
 if(!assinaturaUsuario||assinaturaUsuario.geracao!==geracaoMfa||recuperandoSenha)return false;
 if(assinaturaConsulta){const anterior=await assinaturaConsulta;if(!forcar||!anterior)return anterior}
 if(!assinaturaUsuario||assinaturaUsuario.geracao!==geracaoMfa||recuperandoSenha)return false;
 if(assinaturaConsulta)return assinaturaConsulta;
 const versao=assinaturaVersao;
 const vigente=()=>versao===assinaturaVersao&&assinaturaUsuario?.geracao===geracaoMfa&&!recuperandoSenha;
 const tarefa=(async()=>{
  try{
   const estado=await consultarEstadoAssinatura();
   if(!vigente())return false;
   assinaturaEstado=estado;
   if(!estado.franquias.acesso_operacional||estado.adequacao.precisa_adequacao){mostrarBloqueioAssinatura(estado);return false}
   renderizarAssinatura();
   renderizarCadastrosAssinatura(estado.adequacao);
   agendarConsultaAssinatura();
   return true;
  }catch(e){
   if(vigente()){assinaturaEstado=null;mostrarBloqueioAssinatura()}
   return false;
  }
 })();
 assinaturaConsulta=tarefa;
 try{return await tarefa}finally{if(assinaturaConsulta===tarefa)assinaturaConsulta=null}
}

function renderizarUsoAssinatura(){
 const {franquias:f,contrato:c}=assinaturaEstado,host=assinaturaEl('plano-uso-grid');
 host.replaceChildren();
 for(const [chave,nome] of Object.entries(nomesRecursosAssinatura)){
  const r=f[chave],mensal=chave==='audios'||chave==='movimentacoes';
  const usado=chave==='audios'?r.consumidos+r.reservados:chave==='movimentacoes'?r.consumidas:r.ativas;
  const item=assinaturaElemento('div','assinatura-recurso');item.dataset.esgotado=String(!disponivelAssinatura(chave));
  item.append(assinaturaElemento('div','assinatura-recurso-head',nome));
  item.append(assinaturaElemento('strong','',r.limite===null?String(usado)+' / ∞':usado+' / '+r.limite));
  if(r.limite!==null){
   const barra=document.createElement('progress');barra.max=Math.max(1,r.limite);barra.value=Math.min(usado,barra.max);if(r.limite===0)barra.value=1;
   barra.setAttribute('aria-label',nome+': '+usado+' de '+r.limite);item.append(barra);
  }
  const restantes=r.limite===null?'Sem limite':Math.max(0,r.limite-usado)+' '+(mensal?'disponíveis':'vagas');
  item.append(assinaturaElemento('small','',restantes+(chave==='audios'&&r.reservados?' · '+r.reservados+' em processamento':'')));
  host.append(item);
 }
 assinaturaEl('plano-uso-periodo').textContent=c.status==='tolerancia'?'Limites do período anterior · aguardando pagamento.':'Período atual: desde '+dataAssinatura(f.inicio_ciclo)+' · termina em '+dataHoraAssinatura(c.cortesia&&c.fim_cortesia&&new Date(c.fim_cortesia)<new Date(f.fim_ciclo)?c.fim_cortesia:f.fim_ciclo)+'.';
 assinaturaEl('plano-uso-nota').textContent='Áudios e registros que sobrarem não passam para o próximo mês. Uma movimentação apagada continua contando no limite do mês.\nExcluir uma categoria, forma adicional ou fonte de pagamento ativa libera uma vaga. Cada áudio pode durar até '+f.duracao_max_audio_segundos+' segundos.';
}
function podeDowngradeAssinatura(codigo,destino){return (codigo==='premium'&&destino==='plus')||(codigo==='personalizavel'&&['plus','premium'].includes(destino))}
async function agendarAssinatura(destino){
 if(assinaturaOcupada||!acessoAssinatura()||assinaturaAtual()?.cortesia)return;
 const {contrato,franquias,catalogo}=assinaturaEstado,versao=assinaturaVersao,geracao=geracaoMfa;
 const nome=catalogo.find(p=>p.codigo===destino&&p.vigente)?.nome||destino;
 const dialogo=destino===null
  ?{titulo:'Revogar alteração agendada?',mensagem:'A alteração agendada será desfeita. Seu plano atual será mantido.',confirmar:'Revogar alteração'}
  :destino==='gratuito'
   ?{titulo:'Cancelar renovação?',mensagem:'Você manterá o plano atual até '+dataHoraAssinatura(franquias.fim_ciclo)+'.',confirmar:'Cancelar renovação',cancelar:'Manter plano',perigo:true}
   :{titulo:'Agendar mudança para '+nome+'?',mensagem:'A mudança ocorrerá na próxima renovação, após a confirmação do pagamento.',confirmar:'Agendar mudança'};
 assinaturaOcupada=true;
 try{
  if(await abrirDialogoApp(dialogo)!==true)return;
  const atual=assinaturaAtual();
  if(versao!==assinaturaVersao||!acessoAssinatura()||dashboard.hidden||atual?.id!==contrato.id||
   atual.cortesia||atual.status!==contrato.status||atual.plano_agendado_id!==contrato.plano_agendado_id||
   atual.cancelamento_agendado_em!==contrato.cancelamento_agendado_em||assinaturaEstado.franquias.fim_ciclo!==franquias.fim_ciclo)return;
  assinaturaEl('plano-feedback').textContent='';
  await respostaAssinatura(cliente.rpc('agendar_alteracao_assinatura',{p_assinatura:contrato.id,p_destino:destino}));
  if(versao!==assinaturaVersao)return;
  if(await atualizarEstadoAssinatura({forcar:true})&&versao===assinaturaVersao&&acessoAssinatura()){
   const feedback=assinaturaAtual()?.id===contrato.id?resultadoAlteracaoAssinatura(destino,assinaturaEstado):null;
   mostrarFeedbackApp(feedback||{titulo:'Confira seu plano',mensagem:'Sua solicitação foi processada. Confira o estado atual da assinatura.',icone:'pendencias'},geracao);
  }
 }catch(e){if(versao===assinaturaVersao){const msg=e.message||'Não foi possível alterar a assinatura.';await atualizarEstadoAssinatura({forcar:true});if(versao===assinaturaVersao)assinaturaEl('plano-feedback').textContent=msg}}
 finally{if(versao===assinaturaVersao){assinaturaOcupada=false;if(assinaturaBloqueioAtivo)atualizarBotaoRegularizacao()}}
}
// A confirmação reflete o estado realmente consultado após a RPC.
function resultadoAlteracaoAssinatura(destino,estado){
 const {contrato:c,catalogo,franquias:f}=estado;
 if(c.status!=='ativa')return null;
 if(destino===null&&!c.cancelamento_agendado_em&&!c.plano_agendado_id)
  return {titulo:'Revogação solicitada',mensagem:'A alteração agendada foi removida. Seu plano atual será mantido.',icone:'sucesso'};
 if(destino==='gratuito'&&c.cancelamento_agendado_em)
  return {titulo:'Cancelamento solicitado',mensagem:'Seu plano continuará ativo até '+dataHoraAssinatura(c.cancelamento_agendado_em)+'. Depois, sua conta voltará ao plano Gratuito.',icone:'sucesso'};
 const agendado=catalogo.find(p=>p.id===c.plano_agendado_id&&p.codigo===destino);
 if(destino&&destino!=='gratuito'&&agendado&&!c.cancelamento_agendado_em)
  return {titulo:'Mudança solicitada',mensagem:'Sua mudança para '+agendado.nome+' está agendada para '+dataHoraAssinatura(f.fim_ciclo)+', mediante a confirmação do pagamento.',icone:'sucesso'};
 return null;
}
function renderizarCatalogoAssinatura(){
 const {contrato:c,plano,catalogo,franquias:f}=assinaturaEstado,host=assinaturaEl('planos-grid');
 host.replaceChildren();
 for(const codigo of ['gratuito','plus','premium','personalizavel']){
  const p=catalogo.find(p=>p.codigo===codigo&&p.vigente);
  if(!p)continue;
  const atual=plano.codigo===codigo,cond=atual?{...c,valor_centavos:c.valor_contratado_centavos}:p,custom=codigo==='personalizavel'&&!atual;
  const card=assinaturaElemento('article','plano-card');card.dataset.atual=String(atual);
  const head=assinaturaElemento('div','plano-card-head');head.append(assinaturaElemento('h2','',atual?plano.nome:p.nome));
  const preco=atual&&c.cortesia?'Cortesia — sem cobrança':custom?'A combinar':cond.valor_centavos===null?'Preço em definição':cond.valor_centavos===0?'Grátis':dinheiroAssinatura(cond.valor_centavos)+'/mês';
  card.append(head,assinaturaElemento('div','plano-preco',preco),assinaturaElemento('div','plano-limite',custom?'Limites sob medida':descreverLimitePlano(cond.limite_audios,'áudios','áudio',true)));
  const lista=assinaturaElemento('ul','');
  const itens=custom?['Limites e benefícios negociados','Cobrança mensal personalizada','Atendimento pelo suporte']: [
   descreverLimitePlano(cond.limite_movimentacoes,'movimentações','movimentação',true),
   descreverLimitePlano(cond.limite_formas_adicionais,'formas de pagamento adicionais','forma de pagamento adicional'),
   descreverLimitePlano(cond.limite_fontes,'fontes de pagamento','fonte de pagamento'),
   descreverLimitePlano(cond.limite_categorias,'categorias','categoria'),
   cond.acesso_relatorios?'Acesso a relatórios':'Sem acesso a relatórios',
   'Suporte '+({email:'por e-mail',whatsapp:'por WhatsApp',personalizado:'personalizado'}[cond.tipo_suporte]||'negociado')
  ];
  itens.forEach((texto,i)=>{const li=assinaturaElemento('li','',texto);if(!custom&&i===4&&!cond.acesso_relatorios)li.dataset.incluso='false';lista.append(li)});
  card.append(lista);
  let rotulo='Contratação em breve',acao=null;
  if(atual)rotulo='Plano atual';
  else if(c.cortesia)rotulo='Consulte o suporte';
  else if(codigo==='personalizavel')rotulo='Consulte o suporte';
  else if(codigo==='gratuito'&&c.tipo_ciclo==='assinatura'&&c.status==='ativa'){rotulo=c.cancelamento_agendado_em?'Cancelamento agendado':'Mudar para Gratuito';if(!c.cancelamento_agendado_em)acao=()=>agendarAssinatura(codigo)}
  else if(podeDowngradeAssinatura(plano.codigo,codigo)&&c.status==='ativa'&&p.valor_centavos!==null){
   rotulo=c.plano_agendado_id===p.id?'Mudança agendada':'Agendar mudança';if(c.plano_agendado_id!==p.id)acao=()=>agendarAssinatura(codigo);
  }
  card.append(assinaturaBotao(rotulo,'plano-acao'+(atual?' plano-acao-atual':''),acao,!acao));host.append(card);
 }
}
// Apenas um estado de renovação é exibido. Cancelamento tem prioridade sobre a mudança agendada.
function estadoRenovacaoAssinatura({contrato:c,franquias:f,catalogo}){
 if(c.cortesia){
  const prazo=c.fim_cortesia?'Cortesia até '+dataHoraAssinatura(c.fim_cortesia)+'.':'Cortesia sem prazo de expiração.';
  const renovacao=c.fim_cortesia&&new Date(c.fim_cortesia)<=new Date(f.fim_ciclo)?'':' Seus limites são renovados em '+dataHoraAssinatura(f.fim_ciclo)+'.';
  return {aviso:false,texto:prazo+renovacao+' Sem cobrança.'};
 }
 if(c.cancelamento_agendado_em)return {aviso:true,texto:'A assinatura não será renovada. Retorno ao Gratuito em '+dataHoraAssinatura(c.cancelamento_agendado_em)+'.'};
 if(c.status==='tolerancia')return {aviso:true,texto:'Pagamento pendente. Seu plano e seus limites atuais ficam disponíveis até '+dataHoraAssinatura(c.fim_tolerancia)+'.'};
 if(c.plano_agendado_id)return {aviso:true,texto:'Mudança para '+(catalogo.find(p=>p.id===c.plano_agendado_id)?.nome||'o plano agendado')+' em '+dataHoraAssinatura(f.fim_ciclo)+', após a confirmação do pagamento.'};
 return {aviso:false,texto:c.tipo_ciclo==='calendario'?'Os limites de áudios e movimentações são renovados no dia 1 de cada mês.':'Próxima renovação em '+dataHoraAssinatura(f.fim_ciclo)+'.'};
}
function renderizarAssinatura(){
 const {contrato:c,plano,franquias:f}=assinaturaEstado;
 assinaturaEl('plano-atual-nome').textContent=plano.nome+(c.cortesia?' — Cortesia':'');
 assinaturaEl('plano-atual-tag').textContent=c.status==='tolerancia'?'Em tolerância':'Ativo';
 for(const el of document.querySelectorAll('.plano-topo')){el.textContent='✦ '+plano.nome;el.setAttribute('aria-label','Plano atual: '+plano.nome)}
 const estado=estadoRenovacaoAssinatura(assinaturaEstado);
 const ciclo=assinaturaEl('plano-atual-ciclo'),aviso=assinaturaEl('plano-atual-aviso');
 ciclo.textContent=estado.aviso?'':estado.texto;ciclo.hidden=estado.aviso;
 aviso.textContent=estado.aviso?estado.texto:'';aviso.hidden=!estado.aviso;
 renderizarUsoAssinatura();renderizarCatalogoAssinatura();
 const gestao=assinaturaEl('plano-gestao'),acoes=assinaturaEl('plano-gestao-acoes');acoes.replaceChildren();gestao.hidden=c.tipo_ciclo!=='assinatura'||c.cortesia===true;
 if(!gestao.hidden){
  assinaturaEl('plano-gestao-texto').textContent=c.status==='tolerancia'?'Aguardando pagamento para renovar a assinatura.':c.cancelamento_agendado_em||c.plano_agendado_id?'Você pode desfazer a alteração antes do fim do período atual.':'Se cancelar a renovação, você poderá usar seu plano até o fim do período já contratado.';
  if(c.status==='ativa'&&(c.cancelamento_agendado_em||c.plano_agendado_id))acoes.append(assinaturaBotao('Revogar alteração','assinatura-primario',()=>agendarAssinatura(null)));
  if(c.status==='ativa'&&!c.cancelamento_agendado_em)acoes.append(assinaturaBotao('Cancelar renovação','assinatura-secundario',()=>agendarAssinatura('gratuito')));
 }
 assinaturaEl('relatorios-titulo').textContent=f.acesso_relatorios?'Relatórios financeiros':'Relatórios disponíveis no Plus e Premium';
 assinaturaEl('relatorios-mensagem').textContent=f.acesso_relatorios?'Seu plano inclui acesso. Esta área está em desenvolvimento.':'Conheça os planos com acesso aos relatórios financeiros.';
 assinaturaEl('relatorios-planos').hidden=f.acesso_relatorios;
}
assinaturaDialog.addEventListener('cancel',e=>e.preventDefault());
assinaturaDialog.addEventListener('close',()=>{if(assinaturaBloqueioAtivo&&assinaturaUsuario&&!acessoAssinatura()&&!assinaturaDialog.open)assinaturaDialog.showModal()});
assinaturaEl('assinatura-regularizar-form').addEventListener('submit',async e=>{
 e.preventDefault();if(assinaturaOcupada||!assinaturaEstado?.adequacao?.precisa_adequacao)return;
 const versao=assinaturaVersao,usuario=assinaturaUsuario,p={p_assinatura_id:assinaturaEstado.contrato.id};
 for(const g of gruposAssinatura){
  const field=assinaturaEl('assinatura-regularizar-grupos').querySelector('[data-grupo="'+g.chave+'"]');
  p[g.parametro]=field?[...field.querySelectorAll('input:checked')].map(i=>i.value):null;
  if(field&&p[g.parametro].length!==Number(field.dataset.limite))return;
 }
 assinaturaOcupada=true;atualizarBotaoRegularizacao();assinaturaEl('assinatura-bloqueio-erro').textContent='';
 try{
  await respostaAssinatura(cliente.rpc('regularizar_cadastros',p));
  if(versao!==assinaturaVersao)return;
  assinaturaOcupada=false;
  await comCarregamentoPainel(g=>carregarPainel(usuario,g));
 }catch(e){if(versao===assinaturaVersao){assinaturaEl('assinatura-bloqueio-erro').textContent='Não foi possível confirmar a seleção. Atualize e confira os cadastros.';}}
 finally{if(versao===assinaturaVersao){assinaturaOcupada=false;atualizarBotaoRegularizacao()}}
});
assinaturaEl('assinatura-tentar').addEventListener('click',async()=>{
 if(assinaturaOcupada||!assinaturaUsuario)return;
 assinaturaOcupada=true;atualizarBotaoRegularizacao();
 const v=assinaturaVersao,u=assinaturaUsuario;
 try{await comCarregamentoPainel(g=>carregarPainel(u,g))}
 finally{if(v===assinaturaVersao){assinaturaOcupada=false;atualizarBotaoRegularizacao()}}
});
assinaturaEl('assinatura-sair').addEventListener('click',async()=>{
 if(assinaturaOcupada)return;
 limparAssinatura();limparDadosMfa();
 try{await cliente.auth.signOut()}finally{dados=[];mostrarLogin()}
});
assinaturaEl('plano-atualizar').addEventListener('click',()=>void atualizarEstadoAssinatura({forcar:true}));
assinaturaEl('relatorios-planos').addEventListener('click',irParaPlanos);
assinaturaEl('assinatura-limite-fechar').addEventListener('click',()=>assinaturaLimiteDialog.close());
assinaturaEl('assinatura-limite-planos').addEventListener('click',()=>{if(modal.open)modal.close();irParaPlanos()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!dashboard.hidden)void atualizarEstadoAssinatura()});
window.addEventListener('focus',()=>{if(!dashboard.hidden)void atualizarEstadoAssinatura()});
