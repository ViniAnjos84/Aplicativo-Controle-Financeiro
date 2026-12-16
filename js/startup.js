'use strict';

function prepararAberturaPwa(win, doc) {
  const instalado = win.matchMedia('(display-mode: standalone)').matches;
  if (!instalado || !/\bAndroid\b/i.test(win.navigator.userAgent)) return;
  const raiz = doc.documentElement;
  raiz.classList.add('pwa-android');
  // A marca identifica o documento/contexto, não é uma credencial.
  // Recargas e restaurações da mesma janela não devem repetir a onda.
  try {
    const tipo = win.performance.getEntriesByType('navigation')[0]?.type;
    const chave = 'controle-financeiro:pwa-abertura';
    const anterior = win.sessionStorage.getItem(chave);
    win.sessionStorage.setItem(chave, '1');
    if (tipo === 'navigate' && anterior === null &&
        !win.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      raiz.classList.add('pwa-onda-inicial');
    }
  } catch (_) {
    // Se não for possível distinguir a abertura, usar a validação sem efeito.
  }
}

prepararAberturaPwa(window, document);
