// Preferências e saldos mensais: estado exclusivo da sessão atual.
const camposSaldo=['solicitar_saldo_inicial','considerar_saldo_inicial_graficos'];
let preferenciasSaldo={solicitar_saldo_inicial:false,considerar_saldo_inicial_graficos:false};
let usuarioSaldo=null,geracaoSaldo=0,ocupadoSaldo=false;
const controleSaldo=campo=>document.getElementById('saldo-'+campo);
const feedbackSaldo=mensagem=>{document.getElementById('saldo-feedback').textContent=mensagem};
function sincronizarPreferenciasSaldo(){
 document.getElementById('saldo-gerenciar').disabled=!usuarioSaldo||ocupadoSaldo;
 for(const campo of camposSaldo){const el=controleSaldo(campo);el.checked=preferenciasSaldo[campo];el.disabled=!usuarioSaldo||ocupadoSaldo;}
}
function limparSaldos(){
 geracaoSaldo++;usuarioSaldo=null;ocupadoSaldo=false;limparModaisSaldo();
 preferenciasSaldo={solicitar_saldo_inicial:false,considerar_saldo_inicial_graficos:false};
 sincronizarPreferenciasSaldo();feedbackSaldo('');
}
async function carregarPreferenciasSaldo(usuario){
 limparSaldos();const geracao=geracaoSaldo;
 try{
  const {data,error}=await cliente.from('preferencias_usuario').select(camposSaldo.join(',')).eq('user_id',usuario.id).maybeSingle();
  if(geracao!==geracaoSaldo)return;
  if(error)throw error;
  usuarioSaldo=usuario.id;
  if(data)preferenciasSaldo=data;
  sincronizarPreferenciasSaldo();
 }catch(e){if(geracao===geracaoSaldo)feedbackSaldo('Não foi possível carregar as preferências. Entre novamente para tentar.');}
}
async function salvarPreferenciaSaldo(campo,valor){
 if(!usuarioSaldo||ocupadoSaldo||!camposSaldo.includes(campo))return;
 const geracao=geracaoSaldo,uid=usuarioSaldo;
 ocupadoSaldo=true;sincronizarPreferenciasSaldo();feedbackSaldo('');
 try{
  // Enviar somente a preferência alterada para preservar a outra em acessos simultâneos.
  const {data,error}=await cliente.from('preferencias_usuario').upsert({user_id:uid,[campo]:valor},{onConflict:'user_id',defaultToNull:false}).select(camposSaldo.join(',')).single();
  if(geracao!==geracaoSaldo)return;
  if(error)throw error;
  preferenciasSaldo=data;feedbackSaldo('Preferência salva.');atualizar();if(campo==='solicitar_saldo_inicial'&&valor)await solicitarSaldoAtual();
 }catch(e){if(geracao===geracaoSaldo)feedbackSaldo('Não foi possível salvar a preferência.');}
 finally{if(geracao===geracaoSaldo){ocupadoSaldo=false;sincronizarPreferenciasSaldo();}}
}
// Operações de saldo independentes das movimentações.
function validarMesSaldo(mes){
 if(!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(mes)||mes.startsWith('0000'))throw new Error('Mês inválido.');
}
async function consultarSaldosMensais(ano){
 if(!usuarioSaldo||!Number.isInteger(ano)||ano<1||ano>9999)throw new Error('Consulta inválida.');
 const uid=usuarioSaldo,geracao=geracaoSaldo,ref=String(ano).padStart(4,'0');
 const {data,error}=await cliente.from('saldos_mensais').select('mes_referencia,saldo_inicial,ignorado').eq('user_id',uid).gte('mes_referencia',ref+'-01-01').lte('mes_referencia',ref+'-12-01').order('mes_referencia');
 if(geracao!==geracaoSaldo)throw new Error('Sessão alterada.');
 if(error)throw error;return data;
}
async function salvarSaldoMensal(mes,valor,ignorado=false){
 validarMesSaldo(mes);
 if(!usuarioSaldo||typeof ignorado!=='boolean'||(ignorado&&valor!==null))throw new Error('Operação inválida.');
 if(valor!==null&&!/^\d{1,10}(\.\d{1,2})?$/.test(String(valor)))throw new Error('Informe um valor monetário válido.');
 const uid=usuarioSaldo,geracao=geracaoSaldo;
 const {data,error}=await cliente.from('saldos_mensais').upsert({user_id:uid,mes_referencia:mes,saldo_inicial:valor,ignorado},{onConflict:'user_id,mes_referencia'}).select('mes_referencia,saldo_inicial,ignorado').single();
 if(geracao!==geracaoSaldo)throw new Error('Sessão alterada.');
 if(error)throw error;return data;
}
function excluirSaldoMensal(mes){return salvarSaldoMensal(mes,null,true);}
for(const campo of camposSaldo)controleSaldo(campo).addEventListener('change',e=>salvarPreferenciaSaldo(campo,e.target.checked));

const saldoEl=id=>document.getElementById(id);
const modalInicioSaldo=saldoEl('saldo-inicio-dialog'),modalGestaoSaldo=saldoEl('saldo-gestao-dialog');
let mesExcluirSaldo=null;
let mesSolicitado=null,anoGestao=0,linhasSaldo=[],edicaoSaldo=null,ocupadoModalSaldo=false,consultaGestao=0;
const nomesMesSaldo=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
function mesAtualSaldo(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-01';}
function limparModaisSaldo(){
 saldoEl('saldo-valor-erro-dialog').close();
 consultaGestao++;mesExcluirSaldo=null;saldoEl('saldo-excluir-dialog').close();saldoEl('saldo-excluir-texto').textContent='';mesSolicitado=null;linhasSaldo=[];edicaoSaldo=null;ocupadoModalSaldo=false;
 for(const modal of [modalInicioSaldo,modalGestaoSaldo])if(modal.open)modal.close();
 saldoEl('saldo-inicio-valor').value='';saldoEl('saldo-lista').replaceChildren();
 saldoEl('saldo-inicio-erro').textContent='';saldoEl('saldo-gestao-erro').textContent='';
 saldoEl('saldo-ano').value='';bloquearModalSaldo(false);
}
function bloquearModalSaldo(bloquear){
 ocupadoModalSaldo=bloquear;
 for(const modal of [modalInicioSaldo,modalGestaoSaldo])for(const el of modal.querySelectorAll('button,input'))el.disabled=bloquear;
}
function mostrarErroValorSaldo(input){
 const modal=saldoEl('saldo-valor-erro-dialog');
 modal.showModal();
 modal.addEventListener('close',()=>{if(input.isConnected&&input.closest('dialog')?.open)input.focus();},{once:true});
}
function valorDigitadoSaldo(input){
 const valor=input.value.trim().replace(',','.');
 if(!/^\d{1,10}(\.\d{1,2})?$/.test(valor)){mostrarErroValorSaldo(input);throw new Error('SALDO_VALOR_INVALIDO');}
 return valor;
}
async function consultarMesesSaldo(meses){
 if(!usuarioSaldo)throw new Error('Sessão indisponível.');
 const geracao=geracaoSaldo;
 const {data,error}=await cliente.from('saldos_mensais').select('mes_referencia,saldo_inicial,ignorado').eq('user_id',usuarioSaldo).in('mes_referencia',meses);
 if(geracao!==geracaoSaldo)throw new Error('Sessão alterada.');
 if(error)throw error;return data;
}
async function solicitarSaldoAtual(){
 if(!usuarioSaldo||!preferenciasSaldo.solicitar_saldo_inicial||dashboard.hidden||modalInicioSaldo.open||modalGestaoSaldo.open)return;
 const geracao=geracaoSaldo,mes=mesAtualSaldo();
 try{
  const [registro]=await consultarMesesSaldo([mes]);
  if(geracao!==geracaoSaldo||dashboard.hidden||!preferenciasSaldo.solicitar_saldo_inicial||modalInicioSaldo.open||modalGestaoSaldo.open)return;
  if(registro&&(registro.ignorado||registro.saldo_inicial!==null))return;
  mesSolicitado=mes;saldoEl('saldo-inicio-valor').value='';saldoEl('saldo-inicio-erro').textContent='';modalInicioSaldo.showModal();
 }catch(e){if(geracao===geracaoSaldo)feedbackSaldo('Não foi possível consultar o saldo do mês atual.');}
}
async function responderSaldoInicial(ignorar){
 if(ocupadoModalSaldo||!mesSolicitado||!usuarioSaldo)return;
 const geracao=geracaoSaldo,mes=mesSolicitado,erro=saldoEl('saldo-inicio-erro');
 erro.textContent='';
 try{
  const valor=ignorar?null:valorDigitadoSaldo(saldoEl('saldo-inicio-valor'));
  bloquearModalSaldo(true);
  // Não sobrescrever um saldo já confirmado em outra aba ao dispensar a solicitação.
  if(ignorar){
   const {error}=await cliente.from('saldos_mensais').upsert({user_id:usuarioSaldo,mes_referencia:mes,saldo_inicial:null,ignorado:true},{onConflict:'user_id,mes_referencia',ignoreDuplicates:true});
   if(error)throw error;
   if(geracao!==geracaoSaldo)return;
   const {error:erroUpdate}=await cliente.from('saldos_mensais').update({ignorado:true}).eq('user_id',usuarioSaldo).eq('mes_referencia',mes).is('saldo_inicial',null);
   if(erroUpdate)throw erroUpdate;
  }else await salvarSaldoMensal(mes,valor);
  if(geracao!==geracaoSaldo)return;
  modalInicioSaldo.close();mesSolicitado=null;saldoEl('saldo-inicio-valor').value='';atualizar();
 }catch(e){if(geracao===geracaoSaldo&&e.message!=='SALDO_VALOR_INVALIDO')erro.textContent=e instanceof Error?e.message:'Não foi possível salvar o saldo.';}
 finally{if(geracao===geracaoSaldo)bloquearModalSaldo(false);}
}
function botaoSaldo(texto,acao){const b=document.createElement('button');b.type='button';b.textContent=texto;b.className=texto==='Excluir'?'saldo-excluir':texto==='Salvar'?'saldo-salvar':texto==='Cancelar'?'saldo-cancelar':'';b.addEventListener('click',acao);return b;}
function renderizarGestaoSaldo(estado='pronto'){
 const corpo=saldoEl('saldo-lista');corpo.replaceChildren();
 for(let i=0;i<12;i++){
  const mes=String(anoGestao).padStart(4,'0')+'-'+String(i+1).padStart(2,'0')+'-01',reg=linhasSaldo.find(r=>r.mes_referencia===mes),valor=reg?.saldo_inicial;
  const tr=document.createElement('tr'),nome=tr.insertCell(),cel=tr.insertCell(),acoes=tr.insertCell();
  nome.textContent=nomesMesSaldo[i];acoes.className='saldo-acoes';
  if(estado!=='pronto'){
   cel.textContent='—';
   const b=botaoSaldo('Adicionar',()=>{});b.disabled=true;acoes.append(b);
  }else if(edicaoSaldo===mes){
   const input=document.createElement('input');input.type='text';input.inputMode='decimal';input.placeholder='R$ 0,00';input.value=valor==null?'':String(valor).replace('.',',');input.setAttribute('aria-label','Saldo de '+nomesMesSaldo[i]);cel.append(input);
   acoes.append(botaoSaldo('Salvar',()=>alterarGestaoSaldo(mes,input)),botaoSaldo('Cancelar',()=>{edicaoSaldo=null;renderizarGestaoSaldo();}));input.focus();
  }else{
   cel.textContent=valor==null?'Não informado':moeda(Number(valor));
   acoes.append(botaoSaldo(valor==null?'Adicionar':'Editar',()=>{edicaoSaldo=mes;renderizarGestaoSaldo();}));
   if(valor!=null)acoes.append(botaoSaldo('Excluir',()=>{if(ocupadoModalSaldo)return;mesExcluirSaldo=mes;saldoEl('saldo-excluir-texto').textContent='Excluir o saldo inicial de '+nomesMesSaldo[i]+' de '+anoGestao+'?';saldoEl('saldo-excluir-dialog').showModal();}));
  }
  corpo.append(tr);
 }
}
async function carregarGestaoSaldo(ano){
 if(!Number.isInteger(ano)||ano<1||ano>9999||ocupadoModalSaldo)return;
 const geracao=geracaoSaldo,consulta=++consultaGestao;
 anoGestao=ano;saldoEl('saldo-ano').value=ano;linhasSaldo=[];edicaoSaldo=null;renderizarGestaoSaldo('carregando');saldoEl('saldo-gestao-erro').textContent='Carregando…';
 try{
  const dados=await consultarSaldosMensais(ano);
  if(geracao!==geracaoSaldo||consulta!==consultaGestao||!modalGestaoSaldo.open)return;
  linhasSaldo=dados;renderizarGestaoSaldo();saldoEl('saldo-gestao-erro').textContent='';
 }catch(e){if(geracao===geracaoSaldo&&consulta===consultaGestao&&modalGestaoSaldo.open){renderizarGestaoSaldo('erro');saldoEl('saldo-gestao-erro').textContent='Não foi possível consultar os saldos. Selecione o ano novamente.';}}
}
async function alterarGestaoSaldo(mes,input){
 if(ocupadoModalSaldo)return;
 const geracao=geracaoSaldo,erro=saldoEl('saldo-gestao-erro');erro.textContent='';
 try{
  const valor=input?valorDigitadoSaldo(input):null;bloquearModalSaldo(true);
  const reg=input?await salvarSaldoMensal(mes,valor):await excluirSaldoMensal(mes);
  if(geracao!==geracaoSaldo)return;
  linhasSaldo=linhasSaldo.filter(r=>r.mes_referencia!==mes);linhasSaldo.push(reg);edicaoSaldo=null;renderizarGestaoSaldo();atualizar();
 }catch(e){if(geracao===geracaoSaldo&&e.message!=='SALDO_VALOR_INVALIDO')erro.textContent=e instanceof Error?e.message:'Não foi possível alterar o saldo.';}
 finally{if(geracao===geracaoSaldo)bloquearModalSaldo(false);}
}
saldoEl('saldo-inicio-form').addEventListener('submit',e=>{e.preventDefault();responderSaldoInicial(false);});
saldoEl('saldo-ignorar').addEventListener('click',()=>responderSaldoInicial(true));
modalInicioSaldo.addEventListener('cancel',e=>e.preventDefault());
saldoEl('saldo-gerenciar').addEventListener('click',()=>{if(!usuarioSaldo)return;modalGestaoSaldo.showModal();carregarGestaoSaldo(new Date().getFullYear());});
saldoEl('saldo-ano').addEventListener('change',e=>carregarGestaoSaldo(Number(e.target.value)));
saldoEl('saldo-ano-anterior').addEventListener('click',()=>carregarGestaoSaldo(anoGestao-1));
saldoEl('saldo-ano-proximo').addEventListener('click',()=>carregarGestaoSaldo(anoGestao+1));
saldoEl('saldo-gestao-fechar').addEventListener('click',()=>{if(!ocupadoModalSaldo)modalGestaoSaldo.close();});
modalGestaoSaldo.addEventListener('cancel',e=>{if(ocupadoModalSaldo)e.preventDefault();});
modalGestaoSaldo.addEventListener('close',()=>{consultaGestao++;linhasSaldo=[];edicaoSaldo=null;saldoEl('saldo-lista').replaceChildren();});

const modalExcluirSaldo=saldoEl('saldo-excluir-dialog');
modalExcluirSaldo.addEventListener('close',()=>{mesExcluirSaldo=null;saldoEl('saldo-excluir-texto').textContent='';});
saldoEl('saldo-excluir-cancelar').addEventListener('click',()=>modalExcluirSaldo.close());
saldoEl('saldo-excluir-confirmar').addEventListener('click',()=>{const mes=mesExcluirSaldo;mesExcluirSaldo=null;modalExcluirSaldo.close();if(mes&&usuarioSaldo&&modalGestaoSaldo.open&&!ocupadoModalSaldo)alterarGestaoSaldo(mes,null);});

saldoEl('saldo-valor-erro-ok').addEventListener('click',()=>saldoEl('saldo-valor-erro-dialog').close());
