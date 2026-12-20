'use strict';

(() => {
  const status = document.getElementById('pwa-status');
  const install = document.getElementById('pwa-install');
  const update = document.getElementById('pwa-update');
  let prompt = null;
  let registration = null;
  let reloadRequested = false;
  let updateConfirmando = false;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const render = () => {
    install.hidden = !prompt || standalone();
    update.hidden = !registration?.waiting;
    status.textContent = registration?.waiting ? 'Nova versão disponível. Salve suas alterações antes de atualizar.' :
      standalone() ? 'Aplicativo instalado.' :
      prompt ? 'Disponível para instalação.' :
      'Use a opção de instalar aplicativo do navegador. No iPhone, Safari → Compartilhar → Adicionar à Tela de Início.';
  };

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    prompt = event;
    render();
  });
  window.addEventListener('appinstalled', () => { prompt = null; render(); });
  install.addEventListener('click', async () => {
    if (!prompt) return;
    const current = prompt;
    prompt = null;
    try { await current.prompt(); await current.userChoice; } catch (_) {}
    render();
  });
  update.addEventListener('click', async () => {
    if (!registration?.waiting || reloadRequested || updateConfirmando) return;
    const worker = registration.waiting;
    updateConfirmando = true;
    try {
      if (await abrirDialogoApp({titulo:'Atualizar aplicativo?',mensagem:'Salve suas alterações antes de continuar. O aplicativo será recarregado.',confirmar:'Atualizar'}) !== true) return;
      if (registration.waiting !== worker || reloadRequested) return;
      reloadRequested = true;
      update.disabled = true;
      worker.postMessage({type: 'PWA_SKIP_WAITING'});
    } finally {
      updateConfirmando = false;
    }
  });

  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    status.textContent = 'Instalação indisponível neste navegador ou endereço.';
    return;
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadRequested) location.reload();
  });
  const watch = worker => {
    if (worker) worker.addEventListener('statechange', render);
  };
  navigator.serviceWorker.register('./sw.js', {scope: './', updateViaCache: 'none'}).then(reg => {
    registration = reg;
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    render();
    const check = () => reg.update().catch(() => {});
    check();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }).catch(error => {
    status.textContent = 'Não foi possível ativar a instalação. O site continua disponível.';
    console.warn('PWA:', error.message);
  });
})();
