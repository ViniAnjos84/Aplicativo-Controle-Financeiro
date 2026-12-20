// Testes da confirmação de MFA: DOM simulado, API fictícia, nenhum acesso a contas reais.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const els=new Map(),el=id=>{
 if(!els.has(id))els.set(id,{listeners:{},dataset:{},style:{},hidden:false,disabled:false,open:false,isConnected:true,textContent:'',value:'',
  addEventListener(tipo,fn){this.listeners[tipo]=fn},removeAttribute(){},reset(){},showModal(){this.open=true},close(){this.open=false},querySelectorAll(){return[]}});
 return els.get(id);
};
let fatores=[],confirmar=true,erroRemocao=null,erroVerificacao=null,aposRemover=null,aposVerificar=null,remocoes=0,verificacoes=0,atualizacoes=0;
const ctx=vm.createContext({
 console,document:{getElementById:el},dashboard:{hidden:false},recuperandoSenha:false,
 abrirDialogoApp:async()=>confirmar,cancelarDialogoApp(){},
 cliente:{auth:{mfa:{
  getAuthenticatorAssuranceLevel:async()=>({data:{currentLevel:'aal2'},error:null}),
  listFactors:async()=>({data:{totp:fatores},error:null}),
  unenroll:async({factorId})=>{remocoes++;if(!erroRemocao)fatores=fatores.filter(f=>f.id!==factorId);if(aposRemover)aposRemover();return {error:erroRemocao}},
  challengeAndVerify:async()=>{verificacoes++;if(aposVerificar)aposVerificar();return {error:erroVerificacao}}
 }}},
 registrarAtualizacao:()=>{atualizacoes++}
});
const run=s=>vm.runInContext(s,ctx);
run(fs.readFileSync(path.join(root,'js/mfa.js'),'utf8'));
const app=fs.readFileSync(path.join(root,'js/app.js'),'utf8');
run(app.slice(app.indexOf('const feedbackMovimentacao='),app.indexOf("document.getElementById('movimentacao-feedback-ok')")));
run('atualizarBackupMfa=async()=>{registrarAtualizacao()}');
const dialog=el('movimentacao-feedback-dialog'),msg=el('backup-mfa-message'),titulo=el('movimentacao-feedback-titulo');
const dois=()=>[{id:'a',status:'verified'},{id:'b',status:'verified'}];
const reset=()=>{dialog.close();msg.textContent='';fatores=dois();confirmar=true;erroRemocao=erroVerificacao=aposRemover=aposVerificar=null;ctx.dashboard.hidden=false;run('backupMfaPendente=null')};
const remover=()=>run("removerAutenticador('b','Autenticador secundário',document.getElementById('botao-remover'))");
async function cadastrar(codigo='123456'){
 run("backupMfaPendente='c'");
 el('backup-mfa-code').value=codigo;
 await el('backup-mfa-form').listeners.submit({preventDefault(){}});
}
async function main(){
 reset();confirmar=false;await remover();
 assert.equal(remocoes,0);assert.equal(dialog.open,false);
 reset();await remover();
 assert.equal(remocoes,1);assert.equal(fatores.length,1);assert.equal(atualizacoes,1);
 assert.equal(dialog.open,true);assert.equal(dialog.dataset.estado,'sucesso');
 assert.equal(titulo.textContent,'Autenticador removido');assert.equal(msg.textContent,'');
 reset();fatores=[{id:'b',status:'verified'}];await remover();
 assert.equal(remocoes,1);assert.match(msg.textContent,/último autenticador/);assert.equal(dialog.open,false);
 reset();erroRemocao={message:'Falha ao remover'};await remover();
 assert.equal(dialog.open,false);assert.equal(msg.textContent,'Falha ao remover');
 reset();aposRemover=()=>run('geracaoMfa++');await remover();
 assert.equal(dialog.open,false);
 reset();await cadastrar();
 assert.equal(verificacoes,1);assert.equal(dialog.open,true);assert.equal(dialog.dataset.estado,'sucesso');
 assert.equal(titulo.textContent,'Autenticador adicionado');assert.equal(msg.textContent,'');assert.equal(run('backupMfaPendente'),null);
 assert.equal(el('backup-mfa-enroll').hidden,true);
 reset();await cadastrar('123');
 assert.equal(verificacoes,1);assert.equal(dialog.open,false);assert.match(msg.textContent,/seis números/);
 reset();erroVerificacao={message:'Código inválido'};await cadastrar();
 assert.equal(dialog.open,false);assert.equal(msg.textContent,'Código inválido');assert.equal(run('backupMfaPendente'),'c');
 reset();aposVerificar=()=>run("geracaoMfa++;backupMfaPendente='novo'");await cadastrar();
 assert.equal(dialog.open,false);assert.equal(run('backupMfaPendente'),'novo');assert.equal(msg.textContent,'');
 // O CSS só altera o espaçamento entre o aviso e o botão de exclusão.
 const css=fs.readFileSync(path.join(root,'css/style.css'),'utf8');
 assert.match(css,/\.account-extra div>p\{margin:0 0 10px\}/);
 console.log('OK: confirmação MFA padronizada, remoção protegida, cadastro, erros, cancelamento, sessão invalidada e espaçamento.');
}
main().catch(e=>{console.error(e);process.exitCode=1});
