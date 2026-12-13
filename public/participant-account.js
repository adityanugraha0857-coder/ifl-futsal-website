(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const loginView = $('#participantLoginView');
  const dashboard = $('#participantDashboard');
  const loading = $('#participantLoading');
  const roleName = role => ({player:'Pemain',coach:'Pelatih',official:'Ofisial'}[role]||'Peserta');

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        ...(options.body ? {'Content-Type':'application/json'} : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload.error || `Permintaan gagal (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }
  function showMessage(selector, text, error = false) {
    const element = $(selector);
    element.textContent = text;
    element.classList.toggle('error', error);
  }
  function showLogin() {
    loading.hidden = true;
    dashboard.hidden = true;
    loginView.hidden = false;
  }
  async function loadDashboard() {
    const data = await api('/api/participant/me');
    const account = data.account;
    $('#participantName').textContent = account.member_name;
    $('#participantMeta').textContent = `${roleName(account.member_type)} · ${account.team_name}${account.jersey_number === null ? '' : ` · #${account.jersey_number}`}`;
    const participantStatus = $('#participantStatus');
    const memberStatus = String(account.status || '').trim().toLowerCase();
    const isActive = memberStatus === 'active';
    const isInactive = memberStatus === 'inactive';
    participantStatus.textContent = isActive ? 'ACTIVE' : isInactive ? 'INACTIVE' : 'TIDAK DIKETAHUI';
    participantStatus.classList.toggle('inactive', isInactive);
    participantStatus.classList.toggle('unknown', !isActive && !isInactive);
    $('#participantUsername').textContent = account.username;
    $('#participantNewUsername').value = account.username;
    loginView.hidden = true;
    dashboard.hidden = false;
    loading.hidden = true;
    const cardLink = $('#participantCardLink');
    const cardFrame = $('#participantCardFrame');
    cardLink.hidden = true;
    cardFrame.hidden = true;
    try {
      const card = await api('/api/participant/card', {method:'POST', body:'{}'});
      cardLink.href = card.card_url;
      cardLink.hidden = false;
      cardFrame.src = card.card_url;
      cardFrame.hidden = false;
      showMessage('#participantCardMessage', isActive&&account.card_enabled
        ?'Kartu digital siap. QR ini dapat digunakan untuk check-in event yang disetujui admin.'
        :isActive||isInactive
          ?'Kartu digital berstatus NONAKTIF. Akun peserta tetap dapat digunakan untuk login.'
          :'Status kartu belum tersedia. Silakan hubungi admin.');
    } catch (error) {
      showMessage('#participantCardMessage', error.message, true);
    }
  }
  async function initialize() {
    try {
      await loadDashboard();
    } catch (error) {
      if (error.status === 401) {
        showLogin();
      } else {
        loading.textContent = error.message;
      }
    }
  }

  $('#participantLoginForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    showMessage('#participantLoginMessage', 'Memeriksa akun...');
    try {
      await api('/api/participant/login', {
        method:'POST',
        body:JSON.stringify({
          username:$('#participantLoginUsername').value,
          password:$('#participantLoginPassword').value
        })
      });
      form.reset();
      await loadDashboard();
    } catch (error) {
      showMessage('#participantLoginMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#participantAccountForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api('/api/participant/account', {
        method:'PUT',
        body:JSON.stringify({
          current_password:$('#participantCurrentPassword').value,
          username:$('#participantNewUsername').value,
          new_password:$('#participantNewPassword').value
        })
      });
      $('#participantCurrentPassword').value = '';
      $('#participantNewPassword').value = '';
      $('#participantNewUsername').value = result.username;
      $('#participantUsername').textContent = result.username;
      showMessage('#participantAccountMessage', 'Akun berhasil diperbarui.');
    } catch (error) {
      showMessage('#participantAccountMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#participantLogout').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api('/api/participant/logout', {method:'POST', body:'{}'});
      showLogin();
    } catch (error) {
      window.alert(error.message);
    } finally {
      button.disabled = false;
    }
  });
  initialize();
})();
