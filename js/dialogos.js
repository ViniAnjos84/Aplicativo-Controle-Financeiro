'use strict';

// Diálogo do aplicativo: resolve com true, texto confirmado ou null ao cancelar.
// Uma confirmação nunca é reaproveitada após fechar o diálogo ou trocar de sessão.
const dialogoApp=document.getElementById('app-dialog');
const formDialogoApp=document.getElementById('app-dialog-form');
const tituloDialogoApp=document.getElementById('app-dialog-title');
const mensagemDialogoApp=document.getElementById('app-dialog-message');
const campoDialogoApp=document.getElementById('app-dialog-input');
const blocoDialogoApp=document.getElementById('app-dialog-field');
const rotuloDialogoApp=document.getElementById('app-dialog-label');
const erroDialogoApp=document.getElementById('app-dialog-error');
const confirmarDialogoApp=document.getElementById('app-dialog-confirm');
const voltarDialogoApp=document.getElementById('app-dialog-cancel');
let pendenciaDialogoApp=null;

function abrirDialogoApp({titulo,mensagem,confirmar='Confirmar',cancelar='Voltar',perigo=false,entrada=null}){
 if(pendenciaDialogoApp||dialogoApp.open)return Promise.resolve(null);
 tituloDialogoApp.textContent=titulo;
 mensagemDialogoApp.textContent=mensagem;
 mensagemDialogoApp.hidden=!mensagem;
 confirmarDialogoApp.textContent=confirmar;
 voltarDialogoApp.textContent=cancelar;
 dialogoApp.dataset.perigo=String(perigo);
 blocoDialogoApp.hidden=!entrada;
 campoDialogoApp.disabled=!entrada;
 campoDialogoApp.required=!!entrada;
 campoDialogoApp.value=entrada?.valor??'';
 campoDialogoApp.maxLength=entrada?.maximo??100;
 rotuloDialogoApp.textContent=entrada?.rotulo??'Nome';
 erroDialogoApp.textContent='';
 return new Promise(resolve=>{
  pendenciaDialogoApp={resolve,entrada,resultado:null};
  try{
   dialogoApp.showModal();
   if(entrada){campoDialogoApp.focus();campoDialogoApp.select()}
   else voltarDialogoApp.focus();
  }catch{
   pendenciaDialogoApp=null;resolve(null);
  }
 });
}

function finalizarDialogoApp(resultado=null){
 if(!pendenciaDialogoApp||!dialogoApp.open)return;
 pendenciaDialogoApp.resultado=resultado;
 dialogoApp.close();
}

function cancelarDialogoApp(){
 // Inclusive se outra rotina já fechou o modal no mesmo instante.
 if(pendenciaDialogoApp)pendenciaDialogoApp.resultado=null;
 if(dialogoApp.open)dialogoApp.close();
}

formDialogoApp.addEventListener('submit',e=>{
 e.preventDefault();
 if(!pendenciaDialogoApp||!dialogoApp.open)return;
 const entrada=pendenciaDialogoApp.entrada;
 if(!entrada){finalizarDialogoApp(true);return}
 try{
  const valor=entrada.validar?entrada.validar(campoDialogoApp.value):campoDialogoApp.value.trim();
  if(!valor)throw new Error('Informe um nome.');
  finalizarDialogoApp(valor);
 }catch(err){
  erroDialogoApp.textContent=err.message||'Confira o valor informado.';
  campoDialogoApp.focus();
 }
});
campoDialogoApp.addEventListener('input',()=>{erroDialogoApp.textContent=''});
voltarDialogoApp.addEventListener('click',()=>finalizarDialogoApp());
dialogoApp.addEventListener('cancel',e=>{e.preventDefault();cancelarDialogoApp()});
dialogoApp.addEventListener('close',()=>{
 const pendencia=pendenciaDialogoApp;
 pendenciaDialogoApp=null;
 campoDialogoApp.value='';erroDialogoApp.textContent='';
 tituloDialogoApp.textContent='';mensagemDialogoApp.textContent='';
 if(!pendencia)return;
 // O diálogo nativo HTML cuida do foco e do conteúdo inerte enquanto aberto.
 pendencia.resolve(pendencia.resultado);
});
window.addEventListener('hashchange',cancelarDialogoApp);
window.addEventListener('pagehide',cancelarDialogoApp);
