// Testes da lógica dos diálogos com DOM mínimo, sem navegador ou acesso ao banco.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../js/dialogos.js'),'utf8');
class Elemento{
 constructor(){this.open=false;this.listeners={};this.dataset={};this.value='';this.textContent='';}
 addEventListener(tipo,fn){this.listeners[tipo]=fn}
 emitir(tipo){this.listeners[tipo]?.({preventDefault(){}})}
 showModal(){this.open=true}
 close(){if(!this.open)return;this.open=false;setImmediate(()=>this.emitir('close'))}
 focus(){this.focado=true}
 select(){this.selecionado=true}
}
const els=new Map(),el=id=>{if(!els.has(id))els.set(id,new Elemento());return els.get(id)};
const win=new Elemento(),ctx=vm.createContext({document:{getElementById:el},window:win});
vm.runInContext(source,ctx);
const abrir=op=>{ctx.op=op;return vm.runInContext('abrirDialogoApp(op)',ctx)};
const fechar=()=>vm.runInContext('cancelarDialogoApp()',ctx);
const d=el('app-dialog'),f=el('app-dialog-form'),i=el('app-dialog-input');
async function run(){
 let p=abrir({titulo:'Excluir?',mensagem:'<img src=x>',confirmar:'Excluir',perigo:true});
 assert.equal(d.open,true);
 assert.equal(d.dataset.perigo,'true');
 assert.equal(el('app-dialog-message').textContent,'<img src=x>');
 assert.equal(el('app-dialog-cancel').focado,true);
 assert.equal(await abrir({titulo:'Outra solicitação'}),null);
 el('app-dialog-cancel').emitir('click');assert.equal(await p,null);
 p=abrir({titulo:'Agendar mudança?',mensagem:'Confirme'});
 assert.equal(d.dataset.perigo,'false');f.emitir('submit');assert.equal(await p,true);
 p=abrir({titulo:'Revogar?'});d.emitir('cancel');assert.equal(await p,null);
 p=abrir({titulo:'Renomear',entrada:{valor:'Mercado',validar:v=>{if(!v.trim())throw new Error('Informe um nome.');return v.trim()}}});
 assert.equal(i.value,'Mercado');assert.equal(i.selecionado,true);
 i.value=' ';f.emitir('submit');assert.equal(d.open,true);
 assert.equal(el('app-dialog-error').textContent,'Informe um nome.');
 i.value='  Saúde  ';i.emitir('input');assert.equal(el('app-dialog-error').textContent,'');
 f.emitir('submit');assert.equal(await p,'Saúde');assert.equal(i.value,'');
 p=abrir({titulo:'Exclusão'});f.emitir('submit');fechar();assert.equal(await p,null);
 p=abrir({titulo:'Exclusão'});win.emitir('hashchange');assert.equal(await p,null);
 p=abrir({titulo:'Exclusão'});win.emitir('pagehide');assert.equal(await p,null);
 p=abrir({titulo:'Exclusão'});d.close();assert.equal(await p,null);
 // A ausência de uma confirmação jamais dispara a ação.
 p=abrir({titulo:'Excluir?'});assert.equal(d.open,true);el('app-dialog-cancel').emitir('click');assert.equal(await p,null);
 console.log('OK: 22 verificações de diálogos, segurança do texto, cancelamento, confirmação, validação, concorrência e invalidação.');
}
run().catch(e=>{console.error(e);process.exitCode=1});
