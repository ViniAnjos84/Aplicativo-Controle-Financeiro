'use strict';

function prepararAberturaPwa(win, doc) {
  if (!win.matchMedia('(display-mode: standalone)').matches ||
      !/\bAndroid\b/i.test(win.navigator.userAgent)) return;
  const raiz = doc.documentElement;
  raiz.classList.add('pwa-android');

  // A marca antiga no sessionStorage podia sobreviver ao encerramento do PWA.
  // Recargas, histórico e restauração de documento descartado não animam.
  const tipo = win.performance.getEntriesByType?.('navigation')[0]?.type;
  if (tipo !== 'navigate' || doc.wasDiscarded ||
      win.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  raiz.classList.add('pwa-onda-inicial');
  let agendada = false;
  let encerrada = false;
  let timer;
  let observador;
  const limpar = () => {
    encerrada = true;
    win.clearTimeout(timer);
    raiz.classList.remove('pwa-onda-inicial', 'pwa-onda-ativa');
    doc.removeEventListener('visibilitychange', aoMudarVisibilidade);
    win.removeEventListener('pagehide', limpar);
    observador?.disconnect();
  };
  const telaAtiva = () => {
    const tela = doc.getElementById('session-loading');
    const retry = doc.getElementById('session-retry');
    return tela && !tela.hidden && retry && retry.hidden;
  };
  const agendar = () => {
    if (encerrada || agendada || doc.hidden) return;
    if (!telaAtiva()) { limpar(); return; }
    agendada = true;
    // Dois frames para pintar a camada inicial; a breve folga é só visual.
    // A autenticação não espera por frames, timer ou fim da animação.
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => {
      if (encerrada || doc.hidden || !telaAtiva()) { limpar(); return; }
      timer = win.setTimeout(() => {
        if (encerrada || doc.hidden || !telaAtiva()) { limpar(); return; }
        raiz.classList.add('pwa-onda-ativa');
        const onda = doc.querySelector('.session-launch-wave');
        if (onda) onda.addEventListener('animationend', limpar, {once:true});
        else limpar();
      }, 120);
    }));
  };
  function aoMudarVisibilidade() {
    if (doc.hidden && agendada) limpar();
    else if (!doc.hidden) agendar();
  }
  const iniciar = () => {
    if (encerrada || !telaAtiva()) { limpar(); return; }
    const tela = doc.getElementById('session-loading');
    const retry = doc.getElementById('session-retry');
    if (win.MutationObserver) {
      observador = new win.MutationObserver(() => { if (!telaAtiva()) limpar(); });
      observador.observe(tela, {attributes:true, attributeFilter:['hidden']});
      observador.observe(retry, {attributes:true, attributeFilter:['hidden']});
    }
    doc.addEventListener('visibilitychange', aoMudarVisibilidade);
    agendar();
  };
  win.addEventListener('pagehide', limpar, {once:true});
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', iniciar, {once:true});
  else iniciar();
}

function prepararSkeletonAtualizacao(win, doc) {
  const tipo = win.performance.getEntriesByType?.('navigation')[0]?.type;
  // Uma página restaurada após descarte não é uma atualização solicitada.
  if (tipo === 'reload' && !doc.wasDiscarded) {
    doc.documentElement.classList.add('session-reload');
  }
}

prepararSkeletonAtualizacao(window, document);
prepararAberturaPwa(window, document);
