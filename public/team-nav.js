(() => {
  'use strict';
  const nav = document.querySelector('#mainNav');
  const loginLink = document.querySelector('#teamLoginNav');
  const profileLink = document.querySelector('#teamProfileNav');
  const logoutButton = document.querySelector('#teamLogoutNav');
  const menuToggle = document.querySelector('#menuToggle');

  function setLoggedIn(loggedIn) {
    loginLink.hidden = loggedIn;
    profileLink.hidden = !loggedIn;
    logoutButton.hidden = !loggedIn;
  }

  async function refreshTeamNavigation() {
    try {
      const response = await fetch('/api/team/me', {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (response.status === 401) {
        setLoggedIn(false);
        return;
      }
      if (!response.ok) throw new Error('Status login tim tidak dapat dimuat.');
      await response.json();
      setLoggedIn(true);
    } catch (error) {
      console.error('Gagal memuat status login tim pada navbar:', error);
    }
  }

  menuToggle?.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    menuToggle.setAttribute('aria-expanded', String(open));
  });
  nav.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
    nav.classList.remove('open');
    menuToggle?.setAttribute('aria-expanded', 'false');
  }));
  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      const response = await fetch('/api/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Logout gagal. Coba lagi.');
      window.location.assign('/');
    } catch (error) {
      window.alert(error.message);
    } finally {
      logoutButton.disabled = false;
    }
  });
  window.addEventListener('team-auth-changed', refreshTeamNavigation);
  refreshTeamNavigation();
})();
