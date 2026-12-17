/* Assinaturas: a interface consulta o banco; não confirma pagamentos nem define franquias. */
const assinaturaEl=id=>document.getElementById(id);
const assinaturaDialog=assinaturaEl('assinatura-bloqueio');
const assinaturaLimiteDialog=assinaturaEl('assinatura-limite-dialog');
const gruposAssinatura=[
 {chave:'categorias',parametro:'p_categorias',nome:'Categorias'},
 {chave:'formas_adicionais',parametro:'p_formas',nome:'Formas de pagamento adicionais'},
 {chave:'fontes',parametro:'p_fontes',nome:'Fontes de pagamento'}
];
const nomesRecursosAssinatura={audios:'Áudios',movimentacoes:'Movimentações',categorias:'Categorias',formas_adicionais:'Formas adicionais',fontes:'Fontes de pagamento'};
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
function descreverFranquia(limite,recurso,singular=recurso){return limite===null?recurso[0].toUpperCase()+recurso.slice(1)+' sem limite':limite+' '+(limite===1?singular:recurso)}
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
function avisarLimiteAssinatura(recurso){
 const r=assinaturaEstado?.franquias?.[recurso];
 assinaturaEl('assinatura-limite-texto').textContent=recurso==='audios'||recurso==='movimentacoes'
  ? 'Você utilizou a franquia disponível de '+nomesRecursosAssinatura[recurso].toLowerCase()+'. Aguarde a renovação ou consulte os planos.'
  : 'Você atingiu o limite de '+nomesRecursosAssinatura[recurso].toLowerCase()+' ('+(r?.limite??'—')+'). Exclua um cadastro ativo para liberar vaga ou consulte os planos.';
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
 assinaturaEl('plano-gestao').hidden=true;assinaturaEl('plano-atual-aviso').hidden=true;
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
   respostaAssinatura(cliente.from('assinaturas').select('id,plano_id,status,tipo_ciclo,valor_contratado_centavos,limite_audios,limite_movimentacoes,limite_formas_adicionais,limite_fontes,limite_categorias,duracao_max_audio_segundos,acesso_relatorios,tipo_suporte,cancelamento_agendado_em,plano_agendado_id,fim_tolerancia').eq('id',id).is('encerrada_em',null).single()),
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
  field.querySelector('[data-selecao-contagem]').textContent=n+' de '+limite+' selecionados';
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
  :'Não foi possível confirmar sua assinatura ou franquias. Atualize para tentar novamente. Seus dados não serão carregados até a validação.';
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
 const fim=new Date(c.status==='tolerancia'?c.fim_tolerancia:f.fim_ciclo).getTime();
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
  item.append(assinaturaElemento('small','',restantes+(chave==='audios'&&r.reservados?' · '+r.reservados+' reservados':'')));
  host.append(item);
 }
 assinaturaEl('plano-uso-periodo').textContent=c.status==='tolerancia'?'Saldo restante do último ciclo — sem renovação até o pagamento.':'Desde '+dataAssinatura(f.inicio_ciclo)+' · Renova em '+(c.tipo_ciclo==='calendario'?dataAssinatura(f.fim_ciclo):dataHoraAssinatura(f.fim_ciclo))+'.';
 assinaturaEl('plano-uso-nota').textContent='Áudios e movimentações não acumulam; apagar uma movimentação não devolve a franquia. Categorias, formas adicionais e fontes são limitadas ao total ativo; excluir um cadastro ativo libera uma vaga. Cada áudio tem até '+f.duracao_max_audio_segundos+' segundos.';
}
function podeDowngradeAssinatura(codigo,destino){return (codigo==='premium'&&destino==='plus')||(codigo==='personalizavel'&&['plus','premium'].includes(destino))}
async function agendarAssinatura(destino){
 if(assinaturaOcupada||!acessoAssinatura())return;
 const {contrato,franquias,catalogo}=assinaturaEstado,versao=assinaturaVersao;
 const nome=catalogo.find(p=>p.codigo===destino&&p.vigente)?.nome||destino;
 const dialogo=destino===null
  ?{titulo:'Revogar alteração agendada?',mensagem:'A alteração agendada será desfeita. Seu plano atual será mantido.',confirmar:'Revogar alteração'}
  :destino==='gratuito'
   ?{titulo:'Cancelar renovação?',mensagem:'Você manterá o plano atual até '+dataHoraAssinatura(franquias.fim_ciclo)+'.',confirmar:'Cancelar renovação',cancelar:'Manter plano',perigo:true}
   :{titulo:'Agendar mudança para '+nome+'?',mensagem:'A mudança ocorrerá ao fim do ciclo e depende da confirmação do próximo pagamento.',confirmar:'Agendar mudança'};
 assinaturaOcupada=true;
 try{
  if(await abrirDialogoApp(dialogo)!==true)return;
  const atual=assinaturaAtual();
  if(versao!==assinaturaVersao||!acessoAssinatura()||dashboard.hidden||atual?.id!==contrato.id||
   atual.status!==contrato.status||atual.plano_agendado_id!==contrato.plano_agendado_id||
   atual.cancelamento_agendado_em!==contrato.cancelamento_agendado_em||assinaturaEstado.franquias.fim_ciclo!==franquias.fim_ciclo)return;
  assinaturaEl('plano-feedback').textContent='';
  await respostaAssinatura(cliente.rpc('agendar_alteracao_assinatura',{p_assinatura:contrato.id,p_destino:destino}));
  if(versao!==assinaturaVersao)return;
  if(await atualizarEstadoAssinatura({forcar:true})&&versao===assinaturaVersao)assinaturaEl('plano-feedback').textContent='Solicitação atualizada.';
 }catch(e){if(versao===assinaturaVersao){const msg=e.message||'Não foi possível alterar a assinatura.';await atualizarEstadoAssinatura({forcar:true});if(versao===assinaturaVersao)assinaturaEl('plano-feedback').textContent=msg}}
 finally{if(versao===assinaturaVersao){assinaturaOcupada=false;if(assinaturaBloqueioAtivo)atualizarBotaoRegularizacao()}}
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
  const preco=custom?'A combinar':cond.valor_centavos===null?'Preço em definição':cond.valor_centavos===0?'Grátis':dinheiroAssinatura(cond.valor_centavos)+'/mês';
  card.append(head,assinaturaElemento('div','plano-preco',preco),assinaturaElemento('div','plano-limite',custom?'Franquias sob medida':descreverFranquia(cond.limite_audios,'áudios','áudio')+' / '+(codigo==='gratuito'?'mês calendário':'ciclo mensal')));
  const lista=assinaturaElemento('ul','');
  const itens=custom?['Limites e benefícios negociados','Cobrança mensal personalizada','Atendimento pelo suporte']: [
   descreverFranquia(cond.limite_movimentacoes,'movimentações','movimentação')+' por '+(codigo==='gratuito'?'mês':'ciclo'),
   descreverFranquia(cond.limite_formas_adicionais,'formas adicionais','forma adicional'),
   descreverFranquia(cond.limite_fontes,'fontes de pagamento','fonte de pagamento'),
   descreverFranquia(cond.limite_categorias,'categorias','categoria'),
   cond.acesso_relatorios?'Acesso a relatórios':'Sem acesso a relatórios',
   'Suporte '+({email:'por e-mail',whatsapp:'por WhatsApp',personalizado:'personalizado'}[cond.tipo_suporte]||'negociado')
  ];
  itens.forEach((texto,i)=>{const li=assinaturaElemento('li','',texto);if(!custom&&i===4&&!cond.acesso_relatorios)li.dataset.incluso='false';lista.append(li)});
  card.append(lista);
  let rotulo='Contratação em breve',acao=null;
  if(atual)rotulo='Plano atual';
  else if(codigo==='personalizavel')rotulo='Consulte o suporte';
  else if(codigo==='gratuito'&&c.tipo_ciclo==='assinatura'&&c.status==='ativa'){rotulo=c.cancelamento_agendado_em?'Cancelamento agendado':'Mudar para Gratuito';if(!c.cancelamento_agendado_em)acao=()=>agendarAssinatura(codigo)}
  else if(podeDowngradeAssinatura(plano.codigo,codigo)&&c.status==='ativa'&&p.valor_centavos!==null){
   rotulo=c.plano_agendado_id===p.id?'Mudança agendada':'Agendar mudança';if(c.plano_agendado_id!==p.id)acao=()=>agendarAssinatura(codigo);
  }
  card.append(assinaturaBotao(rotulo,'plano-acao'+(atual?' plano-acao-atual':''),acao,!acao));host.append(card);
 }
}
function renderizarAssinatura(){
 const {contrato:c,plano,catalogo,franquias:f}=assinaturaEstado;
 assinaturaEl('plano-atual-nome').textContent=plano.nome;
 assinaturaEl('plano-atual-tag').textContent=c.status==='tolerancia'?'Em tolerância':'Ativo';
 for(const el of document.querySelectorAll('.plano-topo')){el.textContent='✦ '+plano.nome;el.setAttribute('aria-label','Plano atual: '+plano.nome)}
 assinaturaEl('plano-atual-ciclo').textContent=c.tipo_ciclo==='calendario'
  ?'Franquias renovadas no primeiro dia de cada mês, no horário de Brasília.'
  :'Renovação mensal em '+dataHoraAssinatura(f.fim_ciclo)+'.';
 const avisos=[];
 if(c.status==='tolerancia')avisos.push('Pagamento pendente. Benefícios e saldo atuais até '+dataHoraAssinatura(c.fim_tolerancia)+'; sem renovação da franquia.');
 if(c.cancelamento_agendado_em)avisos.push('Retorno ao Gratuito em '+dataHoraAssinatura(c.cancelamento_agendado_em)+'.');
 if(c.plano_agendado_id)avisos.push('Mudança para '+(catalogo.find(p=>p.id===c.plano_agendado_id)?.nome||'o plano agendado')+' no vencimento, mediante pagamento.');
 assinaturaEl('plano-atual-aviso').textContent=avisos.join(' ');assinaturaEl('plano-atual-aviso').hidden=!avisos.length;
 renderizarUsoAssinatura();renderizarCatalogoAssinatura();
 const gestao=assinaturaEl('plano-gestao'),acoes=assinaturaEl('plano-gestao-acoes');acoes.replaceChildren();gestao.hidden=c.tipo_ciclo!=='assinatura';
 if(!gestao.hidden){
  assinaturaEl('plano-gestao-texto').textContent=c.status==='tolerancia'?'Aguardando pagamento para renovar a assinatura.':c.cancelamento_agendado_em||c.plano_agendado_id?'Você pode revogar a alteração antes de vencer.':'A assinatura continua ativa até o fim do ciclo se você cancelar a renovação.';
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
