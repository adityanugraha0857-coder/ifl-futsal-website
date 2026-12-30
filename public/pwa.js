(() => {
  'use strict';

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/service-worker.js')
        .catch(error => console.error('Service worker gagal didaftarkan:', error));
    });
  }

  const isIos = !window.MSStream && (
    /iphone|ipad|ipod/i.test(navigator.userAgent)
    || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1
  );
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches
    || navigator.standalone === true;
  let installPrompt = null;
  let installButton = null;

  if (isStandalone) return;

  const showButton = () => {
    const button = document.createElement('button');
    installButton = button;
    button.type = 'button';
    button.textContent = '＋ Pasang Aplikasi';
    button.setAttribute('aria-label', 'Pasang IFL Event di perangkat ini');
    Object.assign(button.style, {
      position: 'fixed',
      right: '16px',
      bottom: '16px',
      zIndex: '1000',
      padding: '12px 16px',
      border: '1px solid #f8df89',
      borderRadius: '6px',
      background: '#e8c36b',
      color: '#080808',
      font: '700 14px Barlow, Arial, sans-serif',
      boxShadow: '0 4px 18px #0008',
      cursor: 'pointer'
    });

    button.addEventListener('click', async () => {
      if (!installPrompt) {
        if (isIos) {
          window.alert('Untuk memasang IFL Event di iPhone/iPad: buka halaman ini di Safari, ketuk Bagikan, lalu pilih “Tambahkan ke Layar Utama”.');
        } else if (/android/i.test(navigator.userAgent)) {
          window.alert('Untuk memasang IFL Event: buka menu browser (⋮), lalu pilih “Install app” atau “Tambahkan ke layar utama”. Jika pilihan tidak tersedia, buka situs ini di Chrome.');
        } else if (/macintosh|mac os x/i.test(navigator.userAgent)) {
          window.alert('Untuk memasang IFL Event di desktop: gunakan ikon install di bilah alamat Chrome/Edge. Di Safari macOS, pilih File → Add to Dock.');
        } else {
          window.alert('Untuk memasang IFL Event di desktop: gunakan ikon install di bilah alamat atau menu browser Chrome/Edge. Jika pilihan tidak tersedia, buka situs ini dengan Chrome atau Edge.');
        }
        return;
      }

      const prompt = installPrompt;
      installPrompt = null;
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') button.hidden = true;
    });

    document.body.append(button);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', showButton, { once: true });
  } else {
    showButton();
  }

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    if (installButton) installButton.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    const button = document.querySelector('button[aria-label="Pasang IFL Event di perangkat ini"]');
    if (button) button.remove();
  });
})();
