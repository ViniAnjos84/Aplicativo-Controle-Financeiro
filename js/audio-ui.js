/* Gravação local temporária: nenhuma transmissão ou persistência. */
(()=>{
 const painel=document.getElementById('dashboard');
 const dica=document.getElementById('audio-fab-tip');
 const botao=document.getElementById('audio-fab');
 const caixa=document.getElementById('audio-record-panel');
 const status=document.getElementById('audio-record-status');
 const player=document.getElementById('audio-record-player');
 const descartar=document.getElementById('audio-record-discard');
 const chave='controle-financeiro-audio-tip-v1';
 let exibida=false,atual=null,url=null,geracao=0,bloqueado=painel.hidden;
 function limparAudio(){
  player.pause();player.removeAttribute('src');player.load();
  if(url)URL.revokeObjectURL(url);
  url=null;player.hidden=true;descartar.hidden=true;
 }
 function pararCaptura(captura){if(captura)captura.getTracks().forEach(t=>t.stop())}
 function valido(op){return atual===op&&op.geracao===geracao&&!painel.hidden&&!bloqueado}
 function restaurarBotao(){
  botao.disabled=false;botao.classList.remove('gravando');
  botao.setAttribute('aria-label','Iniciar gravação de áudio');botao.title='Gravar áudio';
 }
 function liberar(op){
  if(!op)return;
  const gravador=op.gravador;
  if(gravador){
   gravador.ondataavailable=null;gravador.onstop=null;gravador.onerror=null;
   if(gravador.state!=='inactive'){try{gravador.stop()}catch(_){}}
  }
  pararCaptura(op.stream);op.stream=null;op.gravador=null;op.partes.length=0;
 }
 function invalidar(){
  geracao++;const op=atual;atual=null;liberar(op);
  limparAudio();restaurarBotao();caixa.hidden=true;status.textContent='Pronto para gravar';
 }
 botao.addEventListener('click',async()=>{
  if(painel.hidden||bloqueado)return;
  if(atual){
   if(atual.gravador?.state==='recording'){
    botao.disabled=true;botao.classList.remove('gravando');
    status.textContent='Finalizando gravação...';
    try{atual.gravador.stop();pararCaptura(atual.stream)}catch(_){invalidar();caixa.hidden=false;status.textContent='Erro ao finalizar a gravação.'}
   }
   return;
  }
  limparAudio();caixa.hidden=false;
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
   status.textContent='Este navegador não oferece suporte à gravação de áudio.';return;
  }
  const op={geracao:++geracao,stream:null,gravador:null,partes:[]};atual=op;
  botao.disabled=true;status.textContent='Solicitando acesso ao microfone...';
  try{
   const captura=await navigator.mediaDevices.getUserMedia({audio:true});
   if(!valido(op)){pararCaptura(captura);return}
   op.stream=captura;
   const tipos=['audio/webm;codecs=opus','audio/mp4','audio/webm'];
   const tipo=tipos.find(t=>MediaRecorder.isTypeSupported(t));
   const gravador=new MediaRecorder(captura,tipo?{mimeType:tipo}:undefined);op.gravador=gravador;
   gravador.ondataavailable=e=>{if(valido(op)&&e.data.size)op.partes.push(e.data)};
   gravador.onstop=()=>{
    if(!valido(op)){liberar(op);return}
    try{
     if(!op.partes.length){status.textContent='Nenhum áudio foi capturado.';return}
     url=URL.createObjectURL(new Blob(op.partes,{type:gravador.mimeType||op.partes[0].type}));
     player.src=url;player.hidden=false;descartar.hidden=false;
     status.textContent='Gravação concluída. Ouça abaixo ou descarte. Nada foi enviado.';
    }catch(_){limparAudio();status.textContent='Erro ao finalizar a gravação.'}
    finally{atual=null;liberar(op);restaurarBotao()}
   };
   gravador.onerror=()=>{
    if(!valido(op)){liberar(op);return}
    invalidar();caixa.hidden=false;status.textContent='Erro ao gravar o áudio.';
   };
   gravador.start();botao.disabled=false;botao.classList.add('gravando');
   botao.setAttribute('aria-label','Parar gravação de áudio');botao.title='Parar gravação';
   status.textContent='Gravando... toque no botão vermelho para parar.';
  }catch(e){
   if(!valido(op)){liberar(op);return}
   invalidar();caixa.hidden=false;
   status.textContent=e.name==='NotAllowedError'?'Permita o acesso ao microfone para gravar.':'Não foi possível iniciar a gravação.';
  }
 });
 descartar.addEventListener('click',invalidar);
 document.getElementById('logout-button').addEventListener('click',()=>{bloqueado=true;invalidar()},true);
 const observar=(registros=[])=>{
  if(painel.hidden||registros.some(r=>r.oldValue===null)){
   invalidar();
  }
  bloqueado=painel.hidden;
  if(painel.hidden)return;
  if(exibida)return;
  exibida=true;
  try{if(localStorage.getItem(chave))return;localStorage.setItem(chave,'1')}catch(_){}
  dica.hidden=false;
  setTimeout(()=>{dica.hidden=true},5500);
 };
 new MutationObserver(observar).observe(painel,{attributes:true,attributeFilter:['hidden'],attributeOldValue:true});
 observar();
})();
