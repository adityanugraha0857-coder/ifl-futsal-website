(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
  const rupiah = value => new Intl.NumberFormat('id-ID', {
    style: 'currency', currency: 'IDR', maximumFractionDigits: 0
  }).format(Number(value) || 0);
  const dateTime = value => {
    if (!value) return '—';
    const date = new Date(String(value).replace(' ', 'T') + (String(value).endsWith('Z') ? '' : 'Z'));
    return Number.isNaN(date.getTime())
      ? String(value)
      : new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  };
  const state = {
    catalog: null,
    account: null,
    category: null,
    pendingPaymentId: null,
    paymentPollTimer: null,
    resetToken: ''
  };
  const message = (selector, text, error = false) => {
    const element = $(selector);
    element.textContent = text;
    element.classList.toggle('error', error);
  };
  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: { ...(options.headers || {}), ...(options.body && !options.headers?.['Content-Type'] ? { 'Content-Type': 'application/json' } : {}) },
      credentials: 'same-origin'
    });
    let payload = {};
    try { payload = await response.json(); } catch {}
    if (!response.ok) throw new Error(payload.error || `Permintaan gagal (HTTP ${response.status}).`);
    return payload;
  }
  function showApp(voter) {
    state.account = { ...voter, balance: Number(voter.balance) || 0 };
    document.body.classList.add('voting-authenticated');
    $('#authView').hidden = true;
    $('#votingApp').hidden = false;
    $('#voterName').textContent = voter.name;
    $('#walletBalance').textContent = String(state.account.balance);
    loadAccount();
  }
  function showAuth() {
    state.account = null;
    document.body.classList.remove('voting-authenticated');
    $('#votingApp').hidden = true;
    $('#authView').hidden = false;
  }
  function showAuthMode(mode = 'login') {
    showAuth();
    $('#loginForm').hidden = mode !== 'login';
    $('#registerForm').hidden = mode === 'register' ? false : true;
    $('#forgotPasswordForm').hidden = mode !== 'forgot';
    $('#resetPasswordForm').hidden = mode !== 'reset';
    $('.voting-auth-tabs').hidden = mode === 'forgot' || mode === 'reset';
    $('#loginTab').classList.toggle('active', mode === 'login');
    $('#registerTab').classList.toggle('active', mode === 'register');
  }
  function selectAuthTab(register) {
    $('#loginForm').hidden = register;
    $('#registerForm').hidden = !register;
    $('#loginTab').classList.toggle('active', !register);
    $('#registerTab').classList.toggle('active', register);
    $('#loginTab').setAttribute('aria-selected', String(!register));
    $('#registerTab').setAttribute('aria-selected', String(register));
  }
  async function loadCatalog() {
    state.catalog = await api('/api/voting/catalog');
    $('#eventSelect').innerHTML = '<option value="">Pilih event</option>' + state.catalog.events.map(event =>
      `<option value="${event.id}">${escapeHtml(event.title)}</option>`
    ).join('');
    const automaticPayments = state.catalog.payment_mode === 'automatic';
    $('#voucherGrid').innerHTML = state.catalog.vouchers.map(voucher => `
      <article class="voucher-card">
        <div><div class="voucher-price">${rupiah(voucher.amount)}</div><div class="voucher-points">★ ${voucher.points} POIN VOTING</div></div>
        <button type="button" data-buy-voucher="${voucher.amount}" ${automaticPayments || state.catalog.qris_image_url ? '' : 'disabled'}>
          ${automaticPayments ? 'BUAT QRIS & BAYAR ↗' : state.catalog.qris_image_url ? 'BELI VOUCHER ↗' : 'QRIS BELUM DIATUR'}
        </button>
      </article>`).join('');
    $('#voucherNotice').textContent = automaticPayments
      ? 'QRIS unik dibuat untuk setiap pembelian. Poin masuk otomatis setelah pembayaran berhasil.'
      : state.catalog.qris_image_url
      ? 'Pilih voucher, bayar melalui QRIS, lalu unggah bukti pembayaran. Poin akan aktif setelah admin memverifikasi transaksi.'
      : 'Pembelian voucher belum tersedia. QRIS belum diatur oleh admin.';
  }
  async function loadAccount() {
    try {
      state.account = await api('/api/voting/account');
      $('#voterName').textContent = state.account.voter.name;
      $('#walletBalance').textContent = String(state.account.balance);
      renderPayments(state.account.payments);
      renderPointHistory(state.account.history);
      if (state.category) renderPlayers();
    } catch (error) {
      message('#voteMessage', error.message, true);
    }
  }
  function renderPayments(payments) {
    $('#paymentHistory').innerHTML = payments.length ? payments.map(payment => `
      <tr>
        <td>${escapeHtml(dateTime(payment.created_at))}</td>
        <td>${escapeHtml(rupiah(payment.amount))}<br><span class="password-hint">${payment.points} poin</span></td>
        <td><span class="voting-status ${escapeHtml(payment.status)}">${payment.status === 'approved' ? 'Disetujui' : payment.status === 'rejected' ? 'Ditolak' : payment.provider_order_id ? 'Menunggu pembayaran' : 'Menunggu verifikasi'}</span></td>
        <td>${payment.proof_url ? `<a href="${escapeHtml(payment.proof_url)}" target="_blank" rel="noopener noreferrer">Lihat</a>` : '—'}</td>
      </tr>`).join('') : '<tr><td colspan="4">Belum ada transaksi voucher.</td></tr>';
  }
  function renderPointHistory(history) {
    $('#pointHistory').innerHTML = history.length ? history.map(item => `
      <div class="point-history-row">
        <span>${escapeHtml(item.description)}${item.player_name ? `<small>${escapeHtml(item.player_name)} · ${escapeHtml(item.event_title || 'Event dihapus')} · ${escapeHtml(item.event_category)}</small>` : `<small>${escapeHtml(dateTime(item.created_at))}</small>`}</span>
        <b class="${item.delta_points < 0 ? 'negative' : ''}">${item.delta_points > 0 ? '+' : ''}${item.delta_points} poin</b>
      </div>`).join('') : '<div class="voting-empty">Riwayat poin akan muncul di sini.</div>';
  }
  function fillCategories() {
    const event = state.catalog?.events.find(item => item.id === Number($('#eventSelect').value));
    const select = $('#categorySelect');
    select.innerHTML = event
      ? '<option value="">Pilih kategori</option>' + event.categories.map(category =>
        `<option value="${escapeHtml(category.name)}">${escapeHtml(category.name)}${category.is_open ? '' : ' · TUTUP'}</option>`
      ).join('')
      : '<option value="">Pilih event dahulu</option>';
    select.disabled = !event || !event.categories.length;
    $('#playerGrid').innerHTML = '<div class="voting-empty">Pilih kategori untuk melihat roster pemain.</div>';
    $('#votingCategoryLeaderboard').innerHTML =
      '<p class="voting-leaderboard-empty">Pilih kategori untuk melihat peringkat vote.</p>';
    $('#playerCount').textContent = '';
    $('#categoryStatus').textContent = '';
    state.category = null;
  }
  async function loadCategory() {
    const eventId = Number($('#eventSelect').value);
    const category = $('#categorySelect').value;
    if (!eventId || !category) return;
    const query = new URLSearchParams({ event_id: String(eventId), event_category: category });
    try {
      const data = await api(`/api/voting/category?${query}`);
      state.category = data;
      const status = $('#categoryStatus');
      status.textContent = data.is_open
        ? 'VOTING DIBUKA · Setiap vote menggunakan 1 poin.'
        : 'VOTING KATEGORI INI SEDANG DITUTUP. Peringkat tetap dapat dilihat.';
      status.className = `voting-category-status ${data.is_open ? 'is-open' : 'is-closed'}`;
      renderPlayers();
      renderCategoryLeaderboard(data);
    } catch (error) {
      message('#voteMessage', error.message, true);
    }
  }
  function renderPlayers() {
    const data = state.category;
    if (!data) return;
    const search = $('#playerSearch').value.trim().toLocaleLowerCase('id-ID');
    const voteTotals = new Map((data.leaderboard || []).map(player =>
      [Number(player.id),Number(player.points) || 0]
    ));
    const players = data.players.filter(player =>
      `${player.name} ${player.team}`.toLocaleLowerCase('id-ID').includes(search)
    );
    $('#playerCount').textContent = `${players.length} pemain`;
    $('#playerGrid').innerHTML = players.length ? players.map(player => `
      <article class="voting-player-card">
        <span class="voting-player-photo">${player.photo
          ? `<img src="/team-logos/${encodeURIComponent(player.photo)}" alt="Foto ${escapeHtml(player.name)}" loading="lazy">`
          : escapeHtml(player.number)}</span>
        <span class="voting-player-main"><b>${escapeHtml(player.name)}</b><small>${escapeHtml(player.team)} · #${escapeHtml(player.number)}</small><small class="voting-player-total">★ ${(voteTotals.get(Number(player.id)) || 0).toLocaleString('id-ID')} SUARA</small></span>
        <div class="voting-player-vote-controls">
          <label>JUMLAH VOTE<input type="number" data-vote-count min="1" max="${Math.max(1, state.account.balance)}" value="1" step="1" inputmode="numeric" aria-label="Jumlah vote untuk ${escapeHtml(player.name)}" ${data.is_open && state.account.balance > 0 ? '' : 'disabled'}></label>
          <button type="button" data-vote-player="${player.id}" ${data.is_open && state.account.balance > 0 ? '' : 'disabled'}>
          ${!data.is_open ? 'VOTING DITUTUP' : state.account.balance < 1 ? 'SALDO KOSONG' : '★ VOTE · 1 POIN'}
          </button>
        </div>
      </article>`).join('') : '<div class="voting-empty">Tidak ada pemain yang cocok atau roster belum disetujui.</div>';
  }
  function renderCategoryLeaderboard(data) {
    const players = [...(data.leaderboard || [])].sort((first, second) =>
      Number(second.points) - Number(first.points) ||
      String(first.name).localeCompare(String(second.name),'id-ID')
    ).slice(0,5);
    if (!players.length) {
      $('#votingCategoryLeaderboard').innerHTML =
        '<p class="voting-leaderboard-empty">Belum ada vote untuk kategori ini.</p>';
      return;
    }
    const highest = Math.max(...players.map(player=>Number(player.points)||0),1);
    $('#votingCategoryLeaderboard').innerHTML = players.map((player,index)=>`
      <div class="voting-leaderboard-row">
        <span class="voting-leaderboard-rank">${String(index+1).padStart(2,'0')}</span>
        <div class="voting-leaderboard-player">
          <b>${escapeHtml(player.name)}</b><small>${escapeHtml(player.team)}</small>
          <span><i style="width:${Math.max(4,Math.round((Number(player.points)||0)/highest*100))}%"></i></span>
        </div>
        <strong>${(Number(player.points)||0).toLocaleString('id-ID')}</strong>
      </div>`).join('');
  }
  async function beginPurchase(amount) {
    try {
      const payment = await api('/api/voting/payments', {
        method: 'POST',
        body: JSON.stringify({ amount })
      });
      state.pendingPaymentId = payment.payment_id;
      $('#paymentInstructions').innerHTML = `
        <div class="payment-package-summary"><span>${escapeHtml(rupiah(payment.amount))}</span><span>${payment.points} POIN</span></div>
        ${payment.payment_mode === 'automatic'
          ? `<p>Pindai QRIS ini dengan aplikasi pembayaran Anda. Poin akan masuk otomatis setelah pembayaran terkonfirmasi.</p><img src="${escapeHtml(payment.qr_url)}" alt="QRIS unik untuk transaksi voucher"><p id="paymentStatus" role="status">Menunggu pembayaran...</p>`
          : `${state.catalog.qris_instructions ? `<p>${escapeHtml(state.catalog.qris_instructions)}</p>` : '<p>Bayar sesuai nominal ke QRIS berikut. Pastikan nominal transfer sesuai paket.</p>'}<img src="${escapeHtml(state.catalog.qris_image_url)}" alt="Kode QRIS IFL Event">`}`;
      $('#proofForm').reset();
      $('#proofForm').hidden = payment.payment_mode === 'automatic';
      message('#proofMessage', '');
      $('#paymentDialog').showModal();
      if (payment.payment_mode === 'automatic') {
        pollPaymentStatus(payment.payment_id);
        state.paymentPollTimer = setInterval(() => pollPaymentStatus(payment.payment_id), 5000);
      }
    } catch (error) {
      message('#voteMessage', error.message, true);
    }
  }
  async function pollPaymentStatus(paymentId) {
    if (state.pendingPaymentId !== paymentId) return;
    try {
      const result = await api(`/api/voting/payments/${paymentId}/status`);
      if (result.status === 'approved') {
        clearInterval(state.paymentPollTimer);
        state.paymentPollTimer = null;
        state.pendingPaymentId = null;
        $('#paymentDialog').close();
        await loadAccount();
        message('#voteMessage', 'Pembayaran berhasil. Poin sudah masuk ke saldo Anda.');
      } else if (result.status === 'rejected') {
        clearInterval(state.paymentPollTimer);
        state.paymentPollTimer = null;
        state.pendingPaymentId = null;
        const status = $('#paymentStatus');
        if (status) {
          status.textContent = 'Pembayaran tidak berhasil atau QRIS sudah kedaluwarsa. Silakan buat transaksi baru.';
          status.classList.add('error');
        }
      }
    } catch (error) {
      const status = $('#paymentStatus');
      if (status) {
        status.textContent = error.message;
        status.classList.add('error');
      }
    }
  }
  $('#loginTab').addEventListener('click', () => selectAuthTab(false));
  $('#registerTab').addEventListener('click', () => selectAuthTab(true));
  $('#votingMenuToggle').addEventListener('click', () => {
    const navigation = $('.voting-nav');
    const isOpen = navigation.classList.toggle('open');
    $('#votingMenuToggle').setAttribute('aria-expanded', String(isOpen));
  });
  $('.voting-nav').addEventListener('click', event => {
    if (!event.target.closest('a')) return;
    $('.voting-nav').classList.remove('open');
    $('#votingMenuToggle').setAttribute('aria-expanded', 'false');
  });
  $('#forgotPasswordLink').addEventListener('click', () => {
    $('#forgotEmail').value = $('#loginEmail').value;
    showAuthMode('forgot');
  });
  $('#backToLogin').addEventListener('click', () => showAuthMode('login'));
  $('#loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    message('#loginMessage', 'Memeriksa akun...');
    try {
      const result = await api('/api/voting/login', {
        method: 'POST',
        body: JSON.stringify({ email: $('#loginEmail').value, password: $('#loginPassword').value })
      });
      $('#loginForm').reset();
      showApp(result.voter);
    } catch (error) {
      message('#loginMessage', error.message, true);
    }
  });
  $('#forgotPasswordForm').addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('button[type="submit"]', event.currentTarget);
    button.disabled = true;
    message('#forgotMessage', '');
    try {
      const result = await api('/api/voting/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: $('#forgotEmail').value })
      });
      message('#forgotMessage', result.message);
    } catch (error) {
      message('#forgotMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#resetPasswordForm').addEventListener('submit', async event => {
    event.preventDefault();
    const password = $('#resetPassword').value;
    if (password !== $('#confirmResetPassword').value) {
      return message('#resetMessage', 'Konfirmasi password tidak sama.', true);
    }
    const button = $('button[type="submit"]', event.currentTarget);
    button.disabled = true;
    message('#resetMessage', '');
    try {
      const result = await api('/api/voting/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token: state.resetToken, password })
      });
      history.replaceState(null, '', location.pathname);
      state.resetToken = '';
      event.currentTarget.reset();
      showAuthMode('login');
      message('#loginMessage', result.message);
    } catch (error) {
      message('#resetMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#registerForm').addEventListener('submit', async event => {
    event.preventDefault();
    message('#registerMessage', 'Membuat akun...');
    try {
      const result = await api('/api/voting/register', {
        method: 'POST',
        body: JSON.stringify({
          name: $('#registerName').value,
          email: $('#registerEmail').value,
          whatsapp: $('#registerWhatsapp').value,
          password: $('#registerPassword').value
        })
      });
      $('#registerForm').reset();
      showApp(result.voter);
    } catch (error) {
      message('#registerMessage', error.message, true);
    }
  });
  $('#logoutButton').addEventListener('click', async () => {
    try {
      await api('/api/voting/logout', { method: 'POST' });
      showAuth();
      selectAuthTab(false);
    } catch (error) {
      message('#voteMessage', error.message, true);
    }
  });
  $('#eventSelect').addEventListener('change', fillCategories);
  $('#categorySelect').addEventListener('change', loadCategory);
  $('#playerSearch').addEventListener('input', renderPlayers);
  $('#playerGrid').addEventListener('input', event => {
    const input = event.target.closest('[data-vote-count]');
    if (!input) return;
    const button = input.closest('.voting-player-card').querySelector('[data-vote-player]');
    button.textContent = input.validity.valid
      ? `★ VOTE · ${Number(input.value)} POIN`
      : `PILIH 1–${state.account.balance} POIN`;
  });
  $('#voucherGrid').addEventListener('click', event => {
    const button = event.target.closest('[data-buy-voucher]');
    if (button && !button.disabled) beginPurchase(Number(button.dataset.buyVoucher));
  });
  $('#playerGrid').addEventListener('click', async event => {
    const button = event.target.closest('[data-vote-player]');
    if (!button || button.disabled || !state.category) return;
    const card = button.closest('.voting-player-card');
    const amountInput = card.querySelector('[data-vote-count]');
    if (!amountInput.reportValidity()) return;
    const voteCount = Number(amountInput.value);
    button.disabled = true;
    message('#voteMessage', `Mengirim ${voteCount} vote...`);
    try {
      const result = await api('/api/voting/votes', {
        method: 'POST',
        body: JSON.stringify({
          event_id: state.category.event_id,
          event_category: state.category.event_category,
          player_id: Number(button.dataset.votePlayer),
          vote_count: voteCount
        })
      });
      state.account.balance = result.balance;
      $('#walletBalance').textContent = String(result.balance);
      message('#voteMessage', `${result.vote_count} vote berhasil! ${result.vote_count} poin telah digunakan.`);
      await Promise.all([loadCategory(), loadAccount()]);
    } catch (error) {
      message('#voteMessage', error.message, true);
      button.disabled = false;
    }
  });
  $('#proofForm').addEventListener('submit', async event => {
    event.preventDefault();
    const file = $('#proofFile').files[0];
    if (!file || !state.pendingPaymentId) return;
    if (file.size > 2 * 1024 * 1024) {
      message('#proofMessage', 'Ukuran bukti maksimal 2 MB.', true);
      return;
    }
    const button = $('#proofForm button[type="submit"]');
    button.disabled = true;
    message('#proofMessage', 'Mengirim bukti pembayaran...');
    try {
      await api(`/api/voting/payments/${state.pendingPaymentId}/proof`, {
        method: 'PUT',
        body: await file.arrayBuffer(),
        headers: { 'Content-Type': file.type }
      });
      $('#paymentDialog').addEventListener('close', () => {
        clearInterval(state.paymentPollTimer);
        state.paymentPollTimer = null;
      });
      $('#paymentDialog').close();
      state.pendingPaymentId = null;
      await loadAccount();
      message('#voteMessage', 'Bukti terkirim. Poin akan masuk setelah admin memverifikasi pembayaran.');
    } catch (error) {
      message('#proofMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#refreshAccount').addEventListener('click', loadAccount);
  $('#year').textContent = String(new Date().getFullYear());

  loadCatalog().catch(error => {
    $('#voucherNotice').textContent = error.message;
  });
  state.resetToken = new URLSearchParams(location.search).get('reset') || '';
  if (state.resetToken) {
    showAuthMode('reset');
    if (!/^[a-f0-9]{64}$/.test(state.resetToken)) {
      message('#resetMessage', 'Link reset password tidak valid.', true);
    }
  } else {
  api('/api/voting/session')
    .then(session => {
      if (session.authenticated) showApp(session.voter);
      else {
        showAuth();
        selectAuthTab(false);
      }
    })
    .catch(error => {
      showAuth();
      message('#loginMessage', 'Server belum dapat dihubungi. Coba muat ulang halaman.', true);
    });
  }
})();
