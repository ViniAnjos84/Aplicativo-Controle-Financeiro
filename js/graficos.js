function renderizarGrafico(dados){const grupos=agruparCategorias(dados),total=grupos.reduce((s,[,v])=>s+v,0),cores=['#8489ff','#48d7ad','#ffb45d','#ff8195','#7bc2ff','#c69eff','#d5cf76'];document.getElementById('total-gastos').textContent=moeda(total);let pos=0;const faixas=grupos.map(([,v],i)=>{const ini=pos;pos+=v/total*100;return `${cores[i%cores.length]} ${ini}% ${pos}%`});document.getElementById('donut').style.background=faixas.length?`conic-gradient(${faixas.join(',')})`:'#303b4c';document.getElementById('legenda').innerHTML=grupos.length?grupos.map(([nome,valor],i)=>`<div class="legend-item"><span class="legend-swatch csp-cor-${i%cores.length}"></span><span class="legend-name">${escapar(nome)}</span><span class="legend-value">${moeda(valor)}</span><span class="legend-pct">${Math.round(valor/total*100)}%</span></div>`).join(''):'<span class="csp-texto-muted">Nenhuma saída neste período.</span>'}

let geracaoFluxoSaldo=0;
async function renderizarFluxoMensal(registros,anoSelecionado,fim){
 const pedido=++geracaoFluxoSaldo;
 const ano=Number(anoSelecionado),ultimo=Number(fim);
 if(!Number.isInteger(ano)||!Number.isInteger(ultimo)||ultimo<1||ultimo>12)return;
 const meses=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
 const datas=[],entradas=[],saidas=[];
 for(let deslocamento=4;deslocamento>=0;deslocamento--){
  const data=new Date(ano,ultimo-1-deslocamento,1);
  const chave=data.getFullYear()+'-'+String(data.getMonth()+1).padStart(2,'0');
  const itens=registros.filter(r=>r.data?.slice(0,7)===chave);
  datas.push(chave);
  entradas.push(itens.filter(r=>normalizar(r.tipo_movimentacao)==='entrada').reduce((v,r)=>v+Number(r.valor||0),0));
  saidas.push(itens.filter(r=>normalizar(r.tipo_movimentacao)==='saida'&&normalizar(r.forma_pagamento)!=='credito').reduce((v,r)=>v+Number(r.valor||0),0));
 }
 const rotulo=chave=>meses[Number(chave.slice(5,7))-1]+'/'+chave.slice(0,4);
 const series=[{nome:'Entradas',cor:'#45d6a1',valores:entradas},{nome:'Saídas',cor:'#ff7384',valores:saidas}];
 const legenda=document.getElementById('fluxo-saldo-legenda');legenda.hidden=true;
 desenharGraficoInterativo('fluxo-grafico',datas,series,false);
 if(usuarioSaldo&&preferenciasSaldo.considerar_saldo_inicial_graficos){
  const geracao=geracaoSaldo;
  try{
   const registrosSaldo=await consultarMesesSaldo(datas.map(k=>k+'-01'));
   if(pedido!==geracaoFluxoSaldo||geracao!==geracaoSaldo)return;
   const saldos=datas.map(k=>registrosSaldo.find(r=>r.mes_referencia===k+'-01')?.saldo_inicial??null);
   desenharGraficoInterativo('fluxo-grafico',datas,series,false,undefined,saldos);
   legenda.hidden=false;
  }catch(e){if(pedido===geracaoFluxoSaldo&&geracao===geracaoSaldo)document.getElementById('fluxo-subtitulo').textContent='Não foi possível consultar os saldos iniciais.';return;}
 }
 if(pedido!==geracaoFluxoSaldo)return;
 document.getElementById('fluxo-subtitulo').textContent='Comparativo de '+rotulo(datas[0])+' a '+rotulo(datas[4])+' · conforme filtros selecionados';
}

function graficoBarrasTemporal(id,datas,series,diario){
 const el=document.getElementById(id);if(!el)return;
 const W=Math.max(760,70+datas.length*(diario?40:76)),H=260,L=65,R=16,T=18,B=44,iw=W-L-R,ih=H-T-B,passo=iw/Math.max(1,datas.length),n=Math.max(1,series.length);
 const max=Math.max(1,...series.flatMap(s=>s.valores)),teto=max*1.1,y=v=>T+ih-v/teto*ih;
 const linhas=[0,.25,.5,.75,1].map(t=>'<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(teto*t)+'" y2="'+y(teto*t)+'" stroke="#303b4c" stroke-dasharray="3 5"/><text x="'+(L-8)+'" y="'+(y(teto*t)+4)+'" text-anchor="end" fill="#8d9aaa" font-size="11">'+Math.round(teto*t).toLocaleString('pt-BR')+'</text>').join('');
 const largura=Math.min(diario?26:38,(passo-8)/n),grupo=largura*n;
 const barras=datas.map((k,j)=>{const centro=L+(j+.5)*passo,rotulo=diario?k.slice(8):k.slice(5)+'/'+k.slice(2,4);
 return series.map((serie,z)=>{const v=Number(serie.valores[j]||0),altura=v/teto*ih,x=centro-grupo/2+z*largura;return '<rect x="'+x+'" y="'+y(v)+'" width="'+Math.max(2,largura-2)+'" height="'+Math.max(0,altura)+'" rx="3" fill="'+serie.cor+'"><title>'+escapar(serie.nome)+' · '+k+': '+moeda(v)+'</title></rect>'}).join('')+'<text x="'+centro+'" y="'+(H-13)+'" text-anchor="middle" fill="#aeb9c9" font-size="11">'+rotulo+'</text>'}).join('');
 el.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Gráfico de barras por período">'+linhas+barras+'</svg>';
}
function serieTemporal(registros,datas,diario){const mapa=new Map();for(const m of registros){const k=String(m.data||'').slice(0,diario?10:7);mapa.set(k,(mapa.get(k)||0)+Number(m.valor||0))}return datas.map(k=>mapa.get(k)||0)}
function renderizarBarrasResumo(registros){
 const {diario,datas}=pontosPeriodo(document.getElementById('inicio').value,document.getElementById('fim').value,document.getElementById('ano').value);
 const saidas=registros.filter(m=>normalizar(m.tipo_movimentacao)==='saida');
 const datasGastos=limitarDatasGrafico(datas,diario);
 desenharGraficoInterativo('resumo-gastos-barras',datasGastos,[{nome:'Gastos',cor:'#ff7384',valores:serieTemporal(saidas,datasGastos,diario)}],diario);
 document.getElementById('resumo-gastos-tag').textContent=diario?'Diário':'Mensal';
 prepararGraficoPagamentos(saidas,datas,diario);
}


/* Gráficos SVG interativos: zoom, escala arredondada e popup responsivo. */
const zoomGraficos=new Map();
function limitarDatasGrafico(datas,diario){
 if(!diario||!datas.length)return datas;
 const hoje=new Date(),mes=hoje.getFullYear()+'-'+String(hoje.getMonth()+1).padStart(2,'0');
 return datas[0].slice(0,7)===mes?datas.slice(0,Math.max(10,hoje.getDate())):datas;
}
function desenharGraficoInterativo(id,datas,series,diario,nomesMeses,saldos){
 const host=document.getElementById(id),W=760,H=260,L=74,R=18,T=18,B=44,iw=W-L-R,ih=H-T-B;
 const passo=iw/Math.max(1,datas.length),quant=Math.max(1,series.length);
 const valores=series.flatMap(s=>s.valores.map(Number)),max=Math.max(0,...valores,...(saldos?series[0].valores.map((v,j)=>Number(v)+Number(saldos[j]??0)):[]));
 const ordem=Math.pow(10,Math.floor(Math.log10(Math.max(1,max/4))));
 const intervalo=[1,2,2.5,5,10].map(n=>n*ordem).find(n=>n>=max/4)||10*ordem;
 const teto=Math.max(intervalo,Math.ceil(max/intervalo)*intervalo),y=v=>T+ih-v/teto*ih;
 const linhas=Array.from({length:Math.round(teto/intervalo)+1},(_,j)=>{const v=j*intervalo;return '<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#303b4c" stroke-dasharray="3 5"/><text x="'+(L-9)+'" y="'+(y(v)+4)+'" text-anchor="end" fill="#aeb9c9" font-size="12">'+v.toLocaleString('pt-BR',{maximumFractionDigits:2})+'</text>'}).join('');
 const largura=Math.min(quant===1?30:24,passo*.76/quant),grupo=largura*quant;
 const barras=datas.map((k,j)=>{
  const centro=L+(j+.5)*passo,rotulo=nomesMeses?nomesMeses[Number(k.slice(5,7))-1]:diario?k.slice(8):k.slice(5)+'/'+k.slice(2,4);
  return series.map((serie,z)=>{
   const v=Number(serie.valores[j]||0),x=centro-grupo/2+z*largura;
   const saldo=saldos?Number(saldos[j]??0):0;
   const detalhe=saldos&&z===0&&saldos[j]!=null?'Entradas: '+moeda(v)+' · Saldo inicial: '+moeda(saldo):'';
   const extra=detalhe?' data-detalhe="'+escapar(detalhe)+'"':'';
   const empilhada=z===0&&saldo>0,alturaTotal=v+saldo;
   const gradiente='saldo-fluxo-'+j;
   const limite=empilhada?100*saldo/alturaTotal:0;
   const definicao=empilhada?'<defs><linearGradient id="'+gradiente+'" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#86EFAC"/><stop offset="'+limite+'%" stop-color="#86EFAC"/><stop offset="'+limite+'%" stop-color="'+serie.cor+'"/><stop offset="100%" stop-color="'+serie.cor+'"/></linearGradient></defs>':'';
   const altura=empilhada?alturaTotal:v;
   const preenchimento=empilhada?'url(#'+gradiente+')':serie.cor;
   return definicao+'<rect class="grafico-interativo-barra"'+extra+' data-data="'+k+'" data-valor="'+v+'" data-serie="'+escapar(serie.nome)+'" tabindex="0" role="button" aria-label="'+escapar(serie.nome)+' '+k+': '+moeda(v)+'" x="'+x+'" y="'+y(altura)+'" width="'+Math.max(2,largura-1)+'" height="'+Math.max(0,altura/teto*ih)+'" rx="3" fill="'+preenchimento+'"></rect>';
  }).join('')+'<text x="'+centro+'" y="'+(H-13)+'" text-anchor="middle" fill="#aeb9c9" font-size="11">'+rotulo+'</text>';
 }).join('');
 host.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Gráfico de barras por período">'+linhas+barras+'</svg>';
 const popup=host.parentElement.querySelector('.grafico-interativo-popup');if(popup)popup.hidden=true;
 zoomGraficos.set(id,zoomGraficos.get(id)||1);
 aplicarZoomGrafico(id);
}
function aplicarZoomGrafico(id){
 const host=document.getElementById(id),svg=host.querySelector('svg');if(!svg)return;
 const zoom=zoomGraficos.get(id)||1;
 svg.style.width=zoom*100+'%';svg.style.height='auto';
 const controles=host.closest('.panel').querySelector('[data-zoom-id="'+id+'"]');
 if(controles){
  controles.querySelector('[data-zoom-valor]').textContent=Math.round(zoom*100)+'%';
  controles.querySelector('[data-zoom-menos]').disabled=zoom<=1;
  controles.querySelector('[data-zoom-mais]').disabled=zoom>=2.5;
 }
}
function mudarZoomGrafico(id,delta){
 zoomGraficos.set(id,Math.min(2.5,Math.max(1,Math.round(((zoomGraficos.get(id)||1)+delta)*4)/4)));
 aplicarZoomGrafico(id);
 if(delta===0)document.getElementById(id).scrollLeft=0;
}
function ocultarPopupGrafico(host){
 const popup=host.parentElement.querySelector('.grafico-interativo-popup');if(popup)popup.hidden=true;
}
function mostrarPopupGrafico(host,barra){
 if(!barra)return;
 const popup=host.parentElement.querySelector('.grafico-interativo-popup'),chave=barra.dataset.data;
 const data=chave.length===10?dataBR(chave):chave.slice(5,7)+'/'+chave.slice(0,4);
 popup.textContent=barra.dataset.detalhe||barra.dataset.serie+' · '+data+' · '+moeda(Number(barra.dataset.valor));
 popup.hidden=false;
 const area=host.parentElement.getBoundingClientRect(),rect=barra.getBoundingClientRect();
 const centro=rect.left+rect.width/2-area.left;
 if(host.id==='resumo-pagamentos-barras'){
  const metade=Math.min(area.width/2,popup.offsetWidth/2+4);
  popup.style.left=Math.max(metade,Math.min(area.width-metade,centro))+'px';
  popup.style.top=Math.max(2,rect.top-area.top-popup.offsetHeight-6)+'px';
 }else{
  const limite=Math.max(70,area.width-70);
  popup.style.left=Math.min(limite,Math.max(70,centro))+'px';
  popup.style.top=Math.max(2,rect.top-area.top-42)+'px';
 }
}
for(const host of document.querySelectorAll('[data-grafico-interativo]')){
 host.addEventListener('pointerover',e=>{
  if(e.pointerType!=='mouse')return;
  const barra=e.target.closest('.grafico-interativo-barra');
  if(barra)mostrarPopupGrafico(host,barra);
 });
 host.addEventListener('pointerout',e=>{
  if(e.pointerType!=='mouse')return;
  const barra=e.target.closest('.grafico-interativo-barra');
  if(barra&&!barra.contains(e.relatedTarget))ocultarPopupGrafico(host);
 });
 host.addEventListener('click',e=>{
  const barra=e.target.closest('.grafico-interativo-barra');
  if(!barra||e.detail===0||window.matchMedia('(hover: hover) and (pointer: fine)').matches)return;
  const selecionada=barra.classList.contains('selecionada');
  host.querySelectorAll('.grafico-interativo-barra').forEach(b=>b.classList.remove('selecionada'));
  if(selecionada){ocultarPopupGrafico(host)}
  else{barra.classList.add('selecionada');mostrarPopupGrafico(host,barra)}
 });
 host.addEventListener('keydown',e=>{
  if(e.key!=='Enter'&&e.key!==' ')return;
  const barra=e.target.closest('.grafico-interativo-barra');if(!barra)return;
  e.preventDefault();
  const selecionada=barra.classList.contains('selecionada');
  host.querySelectorAll('.grafico-interativo-barra').forEach(b=>b.classList.remove('selecionada'));
  if(selecionada)ocultarPopupGrafico(host);
  else{barra.classList.add('selecionada');mostrarPopupGrafico(host,barra)}
 });
 host.addEventListener('scroll',()=>ocultarPopupGrafico(host));
}
document.querySelectorAll('[data-zoom-id]').forEach(controles=>{
 const id=controles.dataset.zoomId;
 controles.querySelector('[data-zoom-menos]').addEventListener('click',()=>mudarZoomGrafico(id,-.25));
 controles.querySelector('[data-zoom-mais]').addEventListener('click',()=>mudarZoomGrafico(id,.25));
 controles.querySelector('[data-zoom-reset]').addEventListener('click',()=>{zoomGraficos.set(id,1);mudarZoomGrafico(id,0)});
});

/* Frequência de pagamentos: contagem de saídas, após os filtros gerais. */
const coresGraficoPagamentos=['#8489ff','#48d7ad','#ffb45d','#ff8195','#7bc2ff','#c69eff','#d5cf76'];
const coresPorPagamento=new Map();
function indiceCorPagamento(chave){
 if(!coresPorPagamento.has(chave))coresPorPagamento.set(chave,coresPorPagamento.size);
 return coresPorPagamento.get(chave)%coresGraficoPagamentos.length;
}
let janelaFrequenciaPagamentos=5,contextoFrequenciaPagamentos=null;
function dataLocalFrequencia(data){
 return data.getFullYear()+'-'+String(data.getMonth()+1).padStart(2,'0')+'-'+String(data.getDate()).padStart(2,'0');
}
function calcularFrequenciaPagamentos(saidas,datas,diario,janela=5,hoje=new Date()){
 const limite=dataLocalFrequencia(hoje);
 const periodos=datas.filter(k=>k<=limite.slice(0,diario?10:7));
 const dias=periodos.map(k=>{
  if(diario)return 1;
  const [ano,mes]=k.split('-').map(Number);
  return k===limite.slice(0,7)?hoje.getDate():new Date(ano,mes,0).getDate();
 });
 const indices=new Map(periodos.map((k,i)=>[k,i]));
 const grupos=new Map();
 for(const m of saidas){
  const dia=String(m.data||'').slice(0,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dia)||dia>limite)continue;
  const i=indices.get(diario?dia:dia.slice(0,7));
  if(i===undefined)continue;
  const nome=String(m.forma_pagamento||'').trim()||'Não informado',chave=normalizar(nome);
  if(!grupos.has(chave))grupos.set(chave,{chave,nome,totais:periodos.map(()=>0)});
  grupos.get(chave).totais[i]++;
 }
 const denominadores=diario?periodos.map((_,i)=>Math.min(i+1,janela)):dias;
 const series=[...grupos.values()].map(g=>({...g,valores:g.totais.map((n,i)=>{
  if(!diario)return n/dias[i];
  const inicio=Math.max(0,i-janela+1);
  return g.totais.slice(inicio,i+1).reduce((s,v)=>s+v,0)/denominadores[i];
 })}));
 return {datas:periodos,dias:denominadores,series,diario};
}
function prepararGraficoPagamentos(saidas,datas,diario){
 // A primeira associação acompanha a ordenação da rosca; depois a cor permanece estável na sessão.
 const totais=new Map();
 for(const m of saidas){
  const chave=normalizar(String(m.forma_pagamento||'').trim()||'Não informado');
  totais.set(chave,(totais.get(chave)||0)+(Number(m.valor)||0));
 }
 for(const [chave] of [...totais].sort((a,b)=>b[1]-a[1]))indiceCorPagamento(chave);
 contextoFrequenciaPagamentos={saidas,datas,diario};
 renderizarFrequenciaPagamentos();
}
function numeroFrequencia(n){return Number(n).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})}
function renderizarFrequenciaPagamentos(){
 if(!contextoFrequenciaPagamentos)return;
 const {saidas,datas,diario}=contextoFrequenciaPagamentos;
 const calculo=calcularFrequenciaPagamentos(saidas,datas,diario,janelaFrequenciaPagamentos);
 const series=calculo.series.map(s=>{
  const indice=indiceCorPagamento(s.chave),ordem=coresPorPagamento.get(s.chave);
  return {...s,indice,cor:coresGraficoPagamentos[indice],traco:Math.floor(ordem/coresGraficoPagamentos.length)%2?'6 4':''};
 });
 document.getElementById('resumo-pagamentos-tag').textContent=diario?'Diário':'Mensal';
 document.getElementById('pagamentos-frequencia-subtitulo').textContent=diario?'Transações por dia':'Média diária por mês';
 document.getElementById('pagamentos-frequencia-periodo').hidden=!diario;
 if(!diario)menuFrequenciaPagamentos.open=false;
 const legenda=document.getElementById('resumo-pagamentos-legenda');legenda.replaceChildren();
 for(const serie of series){
  const item=document.createElement('span'),cor=document.createElement('i');
  item.className='time-legend-item';cor.className='csp-cor-'+serie.indice;
  if(serie.traco)cor.classList.add('frequencia-legenda-tracejada');
  item.append(cor,document.createTextNode(serie.nome));legenda.append(item);
 }
 const host=document.getElementById('resumo-pagamentos-barras'),vazio=!series.length||!calculo.datas.length;
 document.getElementById('pagamentos-grafico-vazio').hidden=!vazio;
 host.closest('.payment-time-section').querySelector('.frequencia-zoom').hidden=vazio;
 legenda.hidden=vazio;
 host.hidden=vazio;
 if(vazio){host.replaceChildren();ocultarPopupGrafico(host);return;}
 desenharFrequenciaPagamentos(host,calculo,series);
}
function desenharFrequenciaPagamentos(host,calculo,series){
 const {datas,dias,diario}=calculo,mobile=larguraFrequenciaMobile.matches;
 const W=mobile?480:760,H=mobile?290:260,L=mobile?45:62,R=mobile?12:18,T=20,B=mobile?37:44,iw=W-L-R,ih=H-T-B;
 const passo=iw/datas.length,x=i=>L+(i+.5)*passo;
 const max=Math.max(0,...series.flatMap(s=>s.valores)),ordem=10**Math.floor(Math.log10(Math.max(.01,max/4)));
 const intervalo=[1,2,2.5,5,10].map(n=>n*ordem).find(n=>n>=max/4)||10*ordem;
 const teto=Math.max(intervalo,Math.ceil(max/intervalo)*intervalo),y=v=>T+ih-v/teto*ih;
 const linhas=Array.from({length:Math.round(teto/intervalo)+1},(_,i)=>{
  const v=i*intervalo;
  return '<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="#303b4c" stroke-dasharray="3 5"/><text x="'+(L-9)+'" y="'+(y(v)+4)+'" text-anchor="end" fill="#aeb9c9" font-size="'+(mobile?14:12)+'">'+v.toLocaleString('pt-BR',{maximumFractionDigits:3})+'</text>';
 }).join('');
 const salto=mobile?Math.max(1,Math.ceil(datas.length/(diario?11:7))):1;
 const rotulos=datas.map((k,i)=>i%salto===0||i===datas.length-1&&i%salto>=salto/2?'<text x="'+x(i)+'" y="'+(H-13)+'" text-anchor="middle" fill="#aeb9c9" font-size="'+(mobile?14:11)+'">'+(diario?k.slice(8):k.slice(5)+'/'+k.slice(2,4))+'</text>':'').join('');
 const curvas=series.map(s=>{
  const pontos=s.valores.map((v,i)=>x(i)+','+y(v)).join(' ');
  const traco=s.traco?' stroke-dasharray="'+s.traco+'"':'';
  return '<polyline points="'+pontos+'" fill="none" stroke="'+s.cor+'" stroke-width="'+(mobile?3:2.5)+'" stroke-linecap="round" stroke-linejoin="round"'+traco+'/>'+s.valores.map((v,i)=>'<circle cx="'+x(i)+'" cy="'+y(v)+'" r="'+(diario?2.2:3.4)+'" fill="'+s.cor+'"/>').join('');
 }).join('');
 // Uma área de interação por data permite consultar inclusive séries sobrepostas em zero.
 const alvos=datas.map((k,i)=>{
  const titulo=diario?dataBR(k):k.slice(5)+'/'+k.slice(0,4);
  const detalhe=[titulo+' · '+dias[i]+(dias[i]===1?' dia':' dias'),...series.map(s=>s.nome+': '+numeroFrequencia(s.valores[i])+' trans./dia · '+s.totais[i]+(diario?' no dia':' no mês'))].join('\n');
  return '<rect class="grafico-interativo-barra frequencia-alvo" data-data="'+k+'" data-detalhe="'+escapar(detalhe)+'" tabindex="0" role="button" aria-label="'+escapar(detalhe.replace(/\n/g,'; '))+'" x="'+(L+i*passo)+'" y="'+T+'" width="'+passo+'" height="'+ih+'" fill="transparent"/>';
 }).join('');
 host.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" role="group" aria-label="Frequência de utilização dos meios de pagamento, transações por dia">'+linhas+rotulos+curvas+alvos+'</svg>';
 ocultarPopupGrafico(host);
 zoomGraficos.set(host.id,zoomGraficos.get(host.id)||1);aplicarZoomGrafico(host.id);
}
const menuFrequenciaPagamentos=document.getElementById('pagamentos-frequencia-menu');
const larguraFrequenciaMobile=window.matchMedia('(max-width:700px)');
function sincronizarMenuFrequencia(menu,valor){
 menu.querySelector('summary').textContent=valor+' dias';
 for(const botao of menu.querySelectorAll('[data-frequencia-janela]')){
  botao.setAttribute('aria-pressed',String(Number(botao.dataset.frequenciaJanela)===valor));
 }
}
function selecionarJanelaFrequencia(menu,valor,aoSelecionar){
 if(![3,5,7].includes(valor))return;
 sincronizarMenuFrequencia(menu,valor);
 menu.open=false;
 menu.querySelector('summary').focus();
 aoSelecionar(valor);
}
menuFrequenciaPagamentos.addEventListener('click',e=>{
 const botao=e.target.closest('[data-frequencia-janela]');
 if(botao)selecionarJanelaFrequencia(menuFrequenciaPagamentos,Number(botao.dataset.frequenciaJanela),valor=>{
  janelaFrequenciaPagamentos=valor;renderizarFrequenciaPagamentos();
 });
});
menuFrequenciaPagamentos.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&menuFrequenciaPagamentos.open){
  e.preventDefault();menuFrequenciaPagamentos.open=false;menuFrequenciaPagamentos.querySelector('summary').focus();
 }
});
document.addEventListener('click',e=>{
 if(!menuFrequenciaPagamentos.contains(e.target))menuFrequenciaPagamentos.open=false;
});
menuFrequenciaPagamentos.addEventListener('focusout',e=>{
 if(e.relatedTarget&&!menuFrequenciaPagamentos.contains(e.relatedTarget))menuFrequenciaPagamentos.open=false;
});
larguraFrequenciaMobile.addEventListener?.('change',renderizarFrequenciaPagamentos);
function limparGraficoFrequenciaPagamentos(){
 contextoFrequenciaPagamentos=null;janelaFrequenciaPagamentos=5;coresPorPagamento.clear();
 menuFrequenciaPagamentos.open=false;sincronizarMenuFrequencia(menuFrequenciaPagamentos,5);
 document.getElementById('resumo-pagamentos-legenda').replaceChildren();
 const host=document.getElementById('resumo-pagamentos-barras');
 host.replaceChildren();ocultarPopupGrafico(host);zoomGraficos.delete(host.id);
}
