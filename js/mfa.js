// Rótulos de interface independentes do aplicativo TOTP e dos nomes legados.
function nomeAutenticador(f,i,fatores){
 const ordenados=[...fatores].sort((a,b)=>String(a.created_at||'').localeCompare(String(b.created_at||''))||String(a.id).localeCompare(String(b.id)));
 return ordenados.indexOf(f)===0?'Autenticador principal':'Autenticador secundário';
}
// Fluxo de segundo fator TOTP. O banco deve exigir aal2 via RLS antes da produção.
let mfaPendente=null;
const mfaScreen=document.getElementById('mfa-screen');
const mfaTitulo=document.getElementById('mfa-title');
const mfaDescricao=document.getElementById('mfa-description');
const mfaQr=document.getElementById('mfa-qr');
const mfaSegredo=document.getElementById('mfa-secret');
const mfaErro=document.getElementById('mfa-error');
const mfaCodigo=document.getElementById('mfa-code');
const mfaBotao=document.getElementById('mfa-submit');

function exibirMfa(modo){
  limparAssinatura();loginScreen.hidden=true;dashboard.hidden=true;mfaScreen.hidden=false;
  mfaErro.textContent='';mfaCodigo.value='';
  const cadastro=modo==='enroll';
  mfaTitulo.textContent=cadastro?'Proteja sua conta':'Verificação em duas etapas';
  mfaDescricao.textContent=cadastro
    ?'Abra seu aplicativo autenticador, leia o QR Code e informe o código de 6 dígitos para concluir a configuração obrigatória.'
    :'Informe o código de 6 dígitos exibido no aplicativo autenticador.';
  document.getElementById('mfa-enroll-details').hidden=!cadastro;
  document.getElementById('mfa-factor-choice').hidden=true;
  mfaBotao.textContent=cadastro?'Ativar autenticação':'Verificar código';
  mfaCodigo.focus();
}
function ocultarMfa(){mfaScreen.hidden=true;mfaPendente=null;mfaQr.removeAttribute('src');mfaSegredo.textContent='';mfaCodigo.value='';}
async function exigirMfa(usuario){
  const geracao=geracaoMfa;
  // Sempre consultar o nível da sessão: restaurar a página não pode pular o MFA.
  const {data:nivel,error:erroNivel}=await cliente.auth.mfa.getAuthenticatorAssuranceLevel();
  if(erroNivel)throw erroNivel;
  const {data:fatores,error:erroFatores}=await cliente.auth.mfa.listFactors();
  if(erroFatores)throw erroFatores;
  const verificados=(fatores.totp||[]).filter(f=>f.status==='verified');
  if(nivel.currentLevel==='aal2'&&verificados.length){ocultarMfa();await prosseguirAposMfa(usuario);return;}
  if(verificados.length){
    mfaPendente={modo:'challenge',factorId:verificados[0].id,usuario};
    exibirMfa('challenge');
    const escolha=document.getElementById('mfa-factor-choice');
    const select=document.getElementById('mfa-factor-select');
    escolha.hidden=verificados.length<2;
    select.replaceChildren(...verificados.map((f,i)=>new Option(nomeAutenticador(f,i,verificados),f.id)));
    select.onchange=()=>{if(mfaPendente)mfaPendente.factorId=select.value;};
    return;
  }
  // Um cadastro interrompido deixa um fator não verificado no Supabase.
  // Não é possível recuperar o segredo/QR Code anterior: descartamos apenas
  // fatores TOTP pendentes antes de gerar um novo.
  const pendentes=(fatores.all||fatores.totp||[]).filter(f=>
    (f.factor_type==='totp'||f.factorType==='totp'||fatores.totp?.some(t=>t.id===f.id)) &&
    f.status==='unverified'
  );
  for(const fator of pendentes){
    const {error:erroRemocao}=await cliente.auth.mfa.unenroll({factorId:fator.id});
    if(erroRemocao)throw new Error('Não foi possível reiniciar o cadastro do autenticador: '+erroRemocao.message);
  }
  const {data:novo,error:erroCadastro}=await cliente.auth.mfa.enroll({
    factorType:'totp',friendlyName:'Autenticador principal'
  });
  if(erroCadastro)throw erroCadastro;
  if(geracao!==geracaoMfa)return;
  mfaPendente={modo:'enroll',factorId:novo.id,usuario};
  exibirMfa('enroll');
  // SVG retornado pelo Supabase: não utilizar geradores externos de QR Code.
  mfaQr.src=novo.totp.qr_code;
  mfaSegredo.textContent=novo.totp.secret;
}
document.getElementById('mfa-form').addEventListener('submit',async evento=>{
  evento.preventDefault();
  if(!mfaPendente||!cliente)return;
  const codigo=mfaCodigo.value.trim();
  if(!/^\d{6}$/.test(codigo)){mfaErro.textContent='Digite os 6 números do aplicativo autenticador.';return;}
  mfaBotao.disabled=true;mfaErro.textContent='';
  try{
    const {data,error}=await cliente.auth.mfa.challengeAndVerify({
      factorId:mfaPendente.factorId,code:codigo
    });
    if(error)throw error;
    const {data:nivel,error:erroNivel}=await cliente.auth.mfa.getAuthenticatorAssuranceLevel();
    if(erroNivel)throw erroNivel;
    if(nivel.currentLevel!=='aal2')throw new Error('A verificação não elevou a sessão para aal2.');
    const usuario=mfaPendente.usuario;
    ocultarMfa();
    await prosseguirAposMfa(usuario);
  }catch(erro){mfaErro.textContent=erro.message||'Não foi possível validar o código.';}
  finally{mfaBotao.disabled=false;}
});
document.getElementById('mfa-cancel').addEventListener('click',async()=>{
  await cliente.auth.signOut();dados=[];ocultarMfa();mostrarLogin();
});

let backupMfaPendente=null;
let geracaoMfa=0;
function limparCadastroReserva(){
 backupMfaPendente=null;
 document.getElementById('backup-mfa-enroll').hidden=true;
 document.getElementById('backup-mfa-qr').removeAttribute('src');
 document.getElementById('backup-mfa-secret').textContent='';
 document.getElementById('backup-mfa-form').reset();
}
function limparDadosMfa(){cancelarDialogoApp();geracaoMfa++;ocultarMfa();limparCadastroReserva();}
function mensagemBackup(texto,erro=false){
 const el=document.getElementById('backup-mfa-message');
 el.textContent=texto;el.style.color=erro?'var(--red)':'var(--green)';
}
function atualizarResumoMfa(ativo){
 const resumo=document.querySelector('.security-summary');
 const icone=resumo.querySelector('.security-summary-icon');
 const estado=resumo.querySelector('.security-state');
 const descricao=resumo.querySelector('.security-summary-copy span');
 resumo.dataset.mfaState=ativo===null?'unknown':ativo?'active':'inactive';
 icone.textContent=ativo===true?'✓':ativo===false?'!':'…';
 estado.textContent=ativo===true?'Ativada':ativo===false?'Desativada':'Não verificada';
 descricao.textContent=ativo===true?'Uma camada extra de proteção para suas movimentações.':ativo===false?'Nenhum autenticador verificado. Configure o MFA para proteger sua conta.':'Não foi possível confirmar a proteção neste momento.';
}
async function atualizarBackupMfa(){
 atualizarResumoMfa(null);
 const {data,error}=await cliente.auth.mfa.listFactors();
 if(error)throw error;
 const ativos=(data.totp||[]).filter(f=>f.status==='verified');
 atualizarResumoMfa(ativos.length>0);
 const status=document.getElementById('backup-mfa-status');
 const lista=document.getElementById('backup-mfa-list');
 const contador=document.getElementById('backup-mfa-count');
 status.textContent=ativos.length===0?'Nenhum autenticador verificado.': '';
 contador.textContent=ativos.length+' de 2 cadastrados';
 lista.replaceChildren();
 ativos.forEach((f,i)=>{
  const item=document.createElement('div');item.className='security-factor';
  const icone=document.createElement('span');icone.className='security-factor-icon';icone.textContent='⌑';icone.setAttribute('aria-hidden','true');
  const info=document.createElement('div');info.className='security-factor-info';
  const nome=document.createElement('strong');nome.textContent=nomeAutenticador(f,i,ativos);
  const descricao=document.createElement('small');descricao.textContent=i===0?'Autenticador cadastrado':'Dispositivo adicional';
  info.append(nome,descricao);
  const tag=document.createElement('span');tag.className='security-factor-tag';tag.textContent='Ativo';
  item.append(icone,info,tag);
  const remover=document.createElement('button');
  remover.type='button';remover.className='security-remove';
  remover.textContent='Remover';remover.disabled=ativos.length<=1;
  remover.title=ativos.length<=1?'Mantenha pelo menos um autenticador ativo.':'Remover este autenticador';
  remover.addEventListener('click',()=>removerAutenticador(f.id,nome.textContent,remover));
  item.append(remover);lista.append(item);
 });
 const botao=document.getElementById('backup-mfa-start');
 botao.disabled=ativos.length>=2;
 botao.textContent=ativos.length>=2?'Limite atingido':ativos.length===0?'Cadastrar principal':'Adicionar secundário';
 document.querySelector('.security-add-copy strong').textContent=ativos.length===0?'Autenticador principal':'Autenticador secundário';
 document.querySelector('.security-add-copy p').textContent=ativos.length>=2
  ?'Dois autenticadores estão ativos. Você pode usar qualquer um deles para entrar.'
  :ativos.length===0?'Cadastre seu primeiro autenticador para proteger a conta.':'Cadastre um segundo aplicativo ou dispositivo para manter o acesso caso perca o principal.';
}
async function removerAutenticador(factorId,nome,botao){
 if(backupMfaPendente){mensagemBackup('Conclua ou cancele o cadastro em andamento antes de remover um autenticador.',true);return;}
 const geracao=geracaoMfa;
 const vigente=()=>geracao===geracaoMfa&&!recuperandoSenha&&!dashboard.hidden;
 botao.disabled=true;
 try{
  const {data:nivel,error:erroNivel}=await cliente.auth.mfa.getAuthenticatorAssuranceLevel();
  if(!vigente())return;
  if(erroNivel)throw erroNivel;
  if(nivel.currentLevel!=='aal2')throw new Error('Faça login novamente com um autenticador para gerenciar seus dispositivos.');
  const {data:fatores,error:erroFatores}=await cliente.auth.mfa.listFactors();
  if(!vigente())return;
  if(erroFatores)throw erroFatores;
  const ativos=(fatores.totp||[]).filter(f=>f.status==='verified');
  if(ativos.length<=1){mensagemBackup('O último autenticador não pode ser removido.',true);await atualizarBackupMfa();return;}
  if(!ativos.some(f=>f.id===factorId)){mensagemBackup('Este autenticador não está mais ativo. Atualizando lista.',true);await atualizarBackupMfa();return;}
  if(await abrirDialogoApp({titulo:'Remover autenticador?',mensagem:'Você não poderá mais usar os códigos de “'+nome+'” para entrar na conta.',confirmar:'Remover',perigo:true})!==true)return;
  if(!vigente()||backupMfaPendente)return;
  mensagemBackup('');
  const {data:atual,error:erroAtual}=await cliente.auth.mfa.listFactors();
  if(!vigente()||backupMfaPendente)return;
  if(erroAtual)throw erroAtual;
  const restantes=(atual.totp||[]).filter(f=>f.status==='verified');
  if(restantes.length<=1||!restantes.some(f=>f.id===factorId))
   throw new Error('Não é possível remover o último autenticador ativo.');
  const {error}=await cliente.auth.mfa.unenroll({factorId});
  if(!vigente())return;
  if(error)throw error;
  await atualizarBackupMfa();
  if(vigente())mostrarFeedbackApp({titulo:'Autenticador removido',mensagem:'A remoção foi concluída com sucesso. Você pode cadastrar outro dispositivo.',icone:'sucesso'},geracao);
 }catch(e){if(vigente())mensagemBackup(e.message||'Não foi possível remover o autenticador.',true);}
 finally{if(vigente()&&botao.isConnected)botao.disabled=false;}
}
async function cancelarBackupMfa(){
 const fator=backupMfaPendente;limparCadastroReserva();
 if(fator){const {error}=await cliente.auth.mfa.unenroll({factorId:fator});if(error)throw error;}
}
document.getElementById('backup-mfa-start').addEventListener('click',async()=>{
 const geracao=geracaoMfa;
 const botao=document.getElementById('backup-mfa-start');botao.disabled=true;mensagemBackup('');
 try{
  const {data:nivel,error:erroNivel}=await cliente.auth.mfa.getAuthenticatorAssuranceLevel();
  if(erroNivel)throw erroNivel;
  const {data:fatores,error:erroFatores}=await cliente.auth.mfa.listFactors();
  if(erroFatores)throw erroFatores;
  const ativos=(fatores.totp||[]).filter(f=>f.status==='verified');
  if(ativos.length===0){
   const {data:usuario,error:erroUsuario}=await cliente.auth.getUser();
   if(erroUsuario)throw erroUsuario;
   await exigirMfa(usuario.user);
   return;
  }
  if(nivel.currentLevel!=='aal2')throw new Error('Entre novamente e confirme seu autenticador antes de cadastrar outro.');
  if(ativos.length!==1)throw new Error('O cadastro secundário exige exatamente um autenticador ativo.');
  if(geracao!==geracaoMfa)return;
  const pendentes=(fatores.all||[]).filter(f=>f.factor_type==='totp'&&f.status==='unverified');
  for(const fator of pendentes){const {error}=await cliente.auth.mfa.unenroll({factorId:fator.id});if(error)throw error;}
  if(geracao!==geracaoMfa)return;
  const nomesOcupados=new Set((fatores.all||ativos).filter(f=>!pendentes.some(p=>p.id===f.id)).map(f=>f.friendly_name));
  const nome=['Autenticador secundário','Autenticador principal'].find(n=>!nomesOcupados.has(n));
  if(!nome)throw new Error('Não há um nome de autenticador disponível. Atualize a lista de dispositivos.');
  const {data,error}=await cliente.auth.mfa.enroll({factorType:'totp',friendlyName:nome});
  if(error)throw error;
  if(geracao!==geracaoMfa)return;
  backupMfaPendente=data.id;
  document.getElementById('backup-mfa-qr').src=data.totp.qr_code;
  document.getElementById('backup-mfa-secret').textContent=data.totp.secret;
  document.getElementById('backup-mfa-enroll').hidden=false;
 }catch(e){mensagemBackup(e.message||'Falha ao cadastrar autenticador.',true);}
 finally{if(!backupMfaPendente)botao.disabled=false;}
});
document.getElementById('backup-mfa-form').addEventListener('submit',async e=>{
 e.preventDefault();if(!backupMfaPendente)return;
 const geracao=geracaoMfa,fator=backupMfaPendente;
 const vigente=()=>geracao===geracaoMfa&&!recuperandoSenha&&!dashboard.hidden;
 const botao=document.getElementById('backup-mfa-verify');
 const codigo=document.getElementById('backup-mfa-code').value.trim();
 if(!/^\d{6}$/.test(codigo)){mensagemBackup('Digite os seis números.',true);return;}
 botao.disabled=true;mensagemBackup('');
 try{
  const {error}=await cliente.auth.mfa.challengeAndVerify({factorId:fator,code:codigo});
  if(!vigente()||backupMfaPendente!==fator)return;
  if(error)throw error;
  limparCadastroReserva();
  await atualizarBackupMfa();
  if(vigente())mostrarFeedbackApp({titulo:'Autenticador adicionado',mensagem:'Seu autenticador secundário foi ativado com sucesso. Mantenha-o em outro dispositivo.',icone:'sucesso'},geracao);
 }catch(e){if(vigente())mensagemBackup(e.message||'Não foi possível confirmar o código.',true);}
 finally{botao.disabled=false;}
});
document.getElementById('backup-mfa-cancel').addEventListener('click',async()=>{
 try{await cancelarBackupMfa();await atualizarBackupMfa();mensagemBackup('Cadastro cancelado.');}
 catch(e){mensagemBackup(e.message||'Não foi possível cancelar.',true);}
});
