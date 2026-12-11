// Preferências e saldos mensais: estado exclusivo da sessão atual.
const camposSaldo=['solicitar_saldo_inicial','considerar_saldo_inicial_graficos'];
let preferenciasSaldo={solicitar_saldo_inicial:false,considerar_saldo_inicial_graficos:false};
let usuarioSaldo=null,geracaoSaldo=0,ocupadoSaldo=false;
const controleSaldo=campo=>document.getElementById('saldo-'+campo);
const feedbackSaldo=mensagem=>{document.getElementById('saldo-feedback').textContent=mensagem};
function sincronizarPreferenciasSaldo(){
 for(const campo of camposSaldo){const el=controleSaldo(campo);el.checked=preferenciasSaldo[campo];el.disabled=!usuarioSaldo||ocupadoSaldo;}
}
function limparSaldos(){
 geracaoSaldo++;usuarioSaldo=null;ocupadoSaldo=false;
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
  const {data,error}=await cliente.from('preferencias_usuario').upsert({user_id:uid,[campo]:valor},{onConflict:'user_id'}).select(camposSaldo.join(',')).single();
  if(geracao!==geracaoSaldo)return;
  if(error)throw error;
  preferenciasSaldo=data;feedbackSaldo('Preferência salva.');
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
