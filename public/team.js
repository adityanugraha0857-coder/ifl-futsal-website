(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const initials = value => String(value || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toLocaleUpperCase('id-ID');
  const formatBirthDate = value => {
    const date = new Date(`${value || ''}T00:00:00`);
    return value && Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }).format(date)
      : 'Tanggal lahir belum diisi';
  };
  const validTeamName = value => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 100;
  const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
  const maxPlayerPhotoSize = 2 * 1024 * 1024;
  const state = { team: null, teamPassCards: [], openEvents: [], deleteAction: null };
  const message = (selector, text, error = false) => {
    const node = $(selector);
    node.textContent = text;
    node.classList.toggle('error', error);
  };
  async function request(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        ...(options.body instanceof Blob ? { 'Content-Type': options.body.type } : {}),
        ...(options.body && !(options.body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    let result = {};
    if (response.status !== 204) {
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        await response.text();
        if (!response.ok) {
          throw new Error(response.status === 404
            ? 'Endpoint belum tersedia di server. Muat ulang server IFL terbaru lalu coba lagi.'
            : `Server mengembalikan respons tidak valid (HTTP ${response.status}).`);
        }
        throw new Error('Respons server tidak valid. Muat ulang halaman dan coba lagi.');
      }
      try {
        result = await response.json();
      } catch {
        throw new Error('Respons JSON dari server tidak valid. Muat ulang halaman dan coba lagi.');
      }
    }
    if (!response.ok) {
      const error = new Error(result.error || 'Permintaan gagal. Silakan coba lagi.');
      error.status = response.status;
      throw error;
    }
    return result;
  }
  function showAuth(mode = 'login') {
    $('#teamLoading').hidden = true;
    $('#authView').hidden = false;
    $('#teamDashboard').hidden = true;
    $('#teamLoginForm').hidden = mode !== 'login';
    $('#teamAuthFooter').hidden = false;
  }
  function openDeleteConfirmation(kind, id, name) {
    const isPlayer = kind === 'player';
    $('#teamDeleteConfirmTitle').textContent = isPlayer ? `Hapus pemain ${name}?` : `Hapus ${name}?`;
    $('#teamDeleteConfirmText').textContent = 'Data yang dihapus tidak dapat dipulihkan.';
    state.deleteAction = { kind, id };
    $('#teamDeleteConfirmDialog').showModal();
  }
  function closeDeleteConfirmation() {
    state.deleteAction = null;
    if ($('#teamDeleteConfirmDialog').open) $('#teamDeleteConfirmDialog').close();
  }
  function renderTeam() {
    const team = state.team;
    $('#teamLoading').hidden = true;
    $('#authView').hidden = true;
    $('#teamDashboard').hidden = false;
    $('#profileTeamName').value = team.team_name;
    const teamType = team.team_type === 'Klub' ? 'Club'
      : team.team_type === 'Sekolah' ? 'Student'
      : (team.team_type || 'Club');
    $('#profileTeamType').value = teamType;
    $('#profileTeamUsername').value = team.username || '';
    $('#teamRegistrationLogoWarning').hidden = Boolean(team.logo_name);
    $('#teamProfileContent').innerHTML = renderProfile(team);
    $('#playerCount').textContent = `(${team.players.length}/300)`;
    $('#staffCount').textContent = `(${team.staff.length}/10)`;
    $('#playerList').innerHTML = team.players.length
      ? team.players.map(player => renderPlayer(player, true)).join('')
      : '<p class="team-list-empty">Belum ada pemain.</p>';
    $('#staffList').innerHTML = team.staff.length ? team.staff.map(member => `
      <article class="team-member-row">
        ${member.photo_name
          ? `<img class="team-member-row-photo" src="/team-logos/${encodeURIComponent(member.photo_name)}" alt="Foto ${escapeHtml(member.name)}">`
          : '<span class="team-member-row-photo-placeholder">FOTO</span>'}
        <div><strong>${escapeHtml(member.name)}</strong><small>${escapeHtml(member.role)} · ${escapeHtml(member.position)}</small></div>
        <button class="mini-btn" type="button" data-edit-staff="${member.id}" aria-label="Edit ${escapeHtml(member.name)}">EDIT</button>
        <button class="mini-btn delete" type="button" data-delete-staff="${member.id}" aria-label="Hapus ${escapeHtml(member.name)}">HAPUS</button>
      </article>`).join('') : '<p class="team-list-empty">Belum ada pelatih atau ofisial.</p>';
  }
  function renderTeamPassCards() {
    const cards = state.teamPassCards;
    const list = $('#teamPassCardList');
    list.innerHTML = cards.length ? cards.map(card => `
      <label class="team-registration-choice${card.downloadable ? '' : ' is-ineligible'}">
        <input type="checkbox" data-team-pass-card value="${card.id}" ${card.downloadable ? '' : 'disabled'} aria-label="Pilih ID Card ${escapeHtml(card.member_name)}">
        <span><strong>${escapeHtml(card.member_name)}</strong>
          <small>${escapeHtml(card.member_type === 'player' ? 'PEMAIN' : card.member_type === 'coach' ? 'PELATIH' : 'OFISIAL')} · ${card.jersey_number === null ? '' : `#${escapeHtml(card.jersey_number)} · `}${escapeHtml(card.position || '—')}</small>
          <small>${card.card_enabled && card.status === 'active' && card.approved
            ? 'ID CARD AKTIF'
            : card.approved
              ? 'ID CARD DINONAKTIFKAN ADMIN'
              : 'ID CARD PRIVAT · MENUNGGU PERSETUJUAN ROSTER'}</small>
        </span>
      </label>`).join('') : '';
    $('#teamPassCardStatus').textContent = cards.length
      ? `${cards.length} ID Card anggota tim tersedia. Kartu privat belum ditampilkan ke publik sampai roster disetujui admin.`
      : 'Belum ada pemain atau staf di profil tim.';
    $('#teamPassSelectAll').disabled = !cards.some(card => card.downloadable);
    $('#teamPassSelectAll').checked = false;
    $('#teamPassDownloadSelected').disabled = true;
  }
  async function loadTeamPassCards() {
    const status = $('#teamPassCardStatus');
    status.textContent = 'Memuat ID Card...';
    try {
      const result = await request('/api/team/pass-cards', {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      state.teamPassCards = Array.isArray(result.cards) ? result.cards : [];
      renderTeamPassCards();
    } catch (error) {
      status.textContent = `ID Card gagal dimuat: ${error.message}`;
      $('#teamPassCardList').replaceChildren();
      $('#teamPassSelectAll').disabled = true;
      $('#teamPassDownloadSelected').disabled = true;
      console.error('Gagal memuat ID Card tim:', error);
    }
  }
  function updateTeamPassSelection() {
    const checkboxes = [...$('#teamPassCardList').querySelectorAll('[data-team-pass-card]:not(:disabled)')];
    const selectedCount = checkboxes.filter(input => input.checked).length;
    $('#teamPassSelectAll').checked = checkboxes.length > 0 && selectedCount === checkboxes.length;
    $('#teamPassDownloadSelected').disabled = selectedCount === 0;
  }
  function selectedTeamEvent() {
    return state.openEvents.find(event => String(event.id) === $('#teamRegistrationEvent').value);
  }
  function registrationBirthYearRule(event, category) {
    if (!event || !category) return null;
    const rules = event.category_birth_year_minimums || {};
    const key = Object.keys(rules).find(name => name.toLocaleLowerCase('id-ID') === category.toLocaleLowerCase('id-ID'));
    if (!key) return null;
    const rawRule = rules[key];
    if (Number.isInteger(Number(rawRule)) && typeof rawRule !== 'object') return { min:Number(rawRule),max:null };
    if (!rawRule || typeof rawRule !== 'object') return null;
    const min=Number.isInteger(rawRule.min)?rawRule.min:null;
    const max=Number.isInteger(rawRule.max)?rawRule.max:null;
    return min !== null || max !== null ? {min,max} : null;
  }
  function updateRegistrationEventDetails(event) {
    const details = $('#teamRegistrationEventDetails');
    if (!event) {
      details.hidden = true;
      details.textContent = '';
      return;
    }
    const formatDate = value => value
      ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
        .format(new Date(`${value}T00:00:00`))
      : '';
    const dates = [formatDate(event.start_date), formatDate(event.end_date)].filter(Boolean);
    const dateLabel = dates.length > 1 ? `${dates[0]} – ${dates[1]}` : dates[0];
    details.textContent = [
      dateLabel,
      event.location,
      `${(event.categories || []).length} kategori`,
      `Maks. ${event.max_players_per_team || 30} pemain/tim`
    ]
      .filter(Boolean).join('  ·  ');
    details.hidden = false;
  }
  function filterRegistrationChoices(kind) {
    const player = kind === 'player';
    const list = $(player ? '#teamRegistrationPlayers' : '#teamRegistrationStaff');
    const search = $(player ? '#teamRegistrationPlayerSearch' : '#teamRegistrationStaffSearch');
    const noResults = $(player ? '#teamRegistrationPlayerNoResults' : '#teamRegistrationStaffNoResults');
    const query = search.value.trim().toLocaleLowerCase('id-ID');
    const choices = [...list.querySelectorAll('[data-registration-choice]')];
    let visibleCount = 0;
    choices.forEach(choice => {
      const matches = choice.textContent.toLocaleLowerCase('id-ID').includes(query);
      choice.hidden = !matches;
      if (matches) visibleCount += 1;
    });
    noResults.hidden = !query || visibleCount > 0;
  }
  function updateRegistrationReadiness() {
    const event = selectedTeamEvent();
    const playerLimit = event?.max_players_per_team || 30;
    const teamName = $('#teamRegistrationName').value.trim();
    const players = $('#teamRegistrationPlayers').querySelectorAll('[data-registration-player]:checked').length;
    const selectedStaff = [...$('#teamRegistrationStaff').querySelectorAll('[data-registration-staff]:checked')]
      .map(input => state.team?.staff.find(member => member.id === Number(input.value)))
      .filter(Boolean);
    const requirements = [
      [teamName.length > 0 && teamName.length <= 100, 'Nama tim wajib diisi (maksimal 100 karakter)'],
      [Boolean(event && $('#teamRegistrationCategory').value), 'Pilih turnamen dan kategori'],
      [Boolean(state.team?.logo_name), 'Logo tim sudah tersedia'],
      [players >= 1 && players <= playerLimit, `Pilih 1–${playerLimit} pemain (${players}/${playerLimit})`],
      [selectedStaff.length >= 1 && selectedStaff.length <= 2, `Pilih 1–2 pelatih/ofisial (${selectedStaff.length}/2)`]
    ];
    $('#teamRegistrationRequirements').innerHTML = requirements.map(([complete, label]) =>
      `<li class="${complete ? 'is-complete' : ''}"><span aria-hidden="true">${complete ? '✓' : '○'}</span>${label}</li>`
    ).join('');
    $('#submitTeamEventRegistration').disabled = requirements.some(([complete]) => !complete);
  }
  function updateRegistrationSelectionCounts() {
    $('#teamRegistrationPlayerCount').textContent =
      `${$('#teamRegistrationPlayers').querySelectorAll('[data-registration-player]:checked').length} dipilih`;
    $('#teamRegistrationStaffCount').textContent =
      `${$('#teamRegistrationStaff').querySelectorAll('[data-registration-staff]:checked').length} dipilih`;
    updateRegistrationReadiness();
  }
  function renderRegistrationChoices() {
    const event = selectedTeamEvent();
    const category = $('#teamRegistrationCategory').value;
    const birthYearRule = registrationBirthYearRule(event, category);
    const canChooseMembers = Boolean(event && category);
    updateRegistrationEventDetails(event);
    $('#teamRegistrationYearRule').textContent = birthYearRule
      ? birthYearRule.min !== null && birthYearRule.max !== null
        ? `Syarat kategori: tahun lahir pemain harus antara ${birthYearRule.min}–${birthYearRule.max}. Pemain di luar rentang tidak bisa dipilih.`
        : birthYearRule.min !== null
          ? `Syarat kategori: pemain harus lahir pada atau setelah tahun ${birthYearRule.min}. Pemain yang tidak memenuhi syarat tidak bisa dipilih.`
          : `Syarat kategori: pemain harus lahir pada atau sebelum tahun ${birthYearRule.max}. Pemain yang tidak memenuhi syarat tidak bisa dipilih.`
      : category ? 'Kategori ini tidak memiliki batas tahun lahir khusus.'
        : 'Pilih turnamen dan kategori terlebih dahulu untuk memilih roster.';
    const players = state.team?.players || [];
    $('#teamRegistrationPlayers').innerHTML = players.length ? players.map(player => {
      const birthYear = /^(\d{4})-\d{2}-\d{2}$/.exec(player.birth_date || '')?.[1];
      const meetsBirthYearRule = !birthYearRule || (birthYear &&
        (birthYearRule.min === null || Number(birthYear) >= birthYearRule.min) &&
        (birthYearRule.max === null || Number(birthYear) <= birthYearRule.max));
      const verified = Number(player.verified) === 1;
      const eligible = canChooseMembers && meetsBirthYearRule;
      const birthLabel = birthYear ? `Lahir ${birthYear}` : 'Tanggal lahir belum lengkap';
      const eligibilityLabel = !canChooseMembers
        ? `${birthLabel} · Pilih kategori terlebih dahulu`
        : !meetsBirthYearRule ? `${birthLabel} · Tidak memenuhi batas tahun lahir`
        : verified ? birthLabel : `${birthLabel} · Belum terverifikasi admin (tetap dapat dipilih)`;
      return `<label class="team-registration-choice${eligible ? '' : ' is-ineligible'}" data-registration-choice>
        <input type="checkbox" data-registration-player value="${player.id}"${eligible ? '' : ' disabled'}>
        <span><strong>#${escapeHtml(player.number)} · ${escapeHtml(player.name)}</strong><small>${escapeHtml(player.position || 'Pemain')} · ${escapeHtml(eligibilityLabel)}</small></span>
      </label>`;
    }).join('') : '<p class="team-registration-empty">Tambahkan pemain di profil tim terlebih dahulu.</p>';
    const staff = state.team?.staff || [];
    $('#teamRegistrationStaff').innerHTML = staff.length ? staff.map(member => `
      <label class="team-registration-choice" data-registration-choice>
        <input type="checkbox" data-registration-staff value="${member.id}"${canChooseMembers ? '' : ' disabled'}>
        <span><strong>${escapeHtml(member.name)}</strong><small>${escapeHtml(member.role)} · ${escapeHtml(member.position)}</small></span>
      </label>`).join('') : '<p class="team-registration-empty">Tambahkan pelatih dan ofisial di profil tim terlebih dahulu.</p>';
    filterRegistrationChoices('player');
    filterRegistrationChoices('staff');
    updateRegistrationSelectionCounts();
  }
  async function loadOpenTeamEvents() {
    state.openEvents = await request('/api/team/open-events', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!$('#teamRegistrationName').value.trim() && state.team?.team_name) {
      $('#teamRegistrationName').value = state.team.team_name;
    }
    $('#teamRegistrationEvent').innerHTML = state.openEvents.length
      ? '<option value="">Pilih turnamen...</option>' + state.openEvents.map(event =>
        `<option value="${event.id}">${escapeHtml(event.title)}</option>`
      ).join('')
      : '<option value="">Belum ada turnamen yang membuka pendaftaran</option>';
    $('#teamRegistrationCategory').innerHTML = '<option value="">Pilih turnamen terlebih dahulu</option>';
    $('#teamRegistrationCategory').disabled = true;
    renderRegistrationChoices();
  }
  function updateRegistrationCategories() {
    const event = selectedTeamEvent();
    const categories = event?.categories || [];
    $('#teamRegistrationCategory').innerHTML = categories.length
      ? '<option value="">Pilih kategori...</option>' + categories.map(category =>
        `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`
      ).join('')
      : '<option value="">Turnamen ini belum memiliki kategori</option>';
    $('#teamRegistrationCategory').disabled = !event || !categories.length;
    renderRegistrationChoices();
  }
  async function openTeamRegistration() {
    $('#teamProfileView').hidden = true;
    $('#teamManageView').hidden = true;
    $('#teamTournamentView').hidden = false;
    $('#teamEventRegistrationMessage').textContent = '';
    $('#teamRegistrationPlayerSearch').value = '';
    $('#teamRegistrationStaffSearch').value = '';
    $('#teamTournamentView').scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      await loadOpenTeamEvents();
    } catch (error) {
      message('#teamEventRegistrationMessage', error.message, true);
    }
  }
  async function submitTeamRegistration(event) {
    event.preventDefault();
    const playerIds = [...$('#teamRegistrationPlayers').querySelectorAll('[data-registration-player]:checked')]
      .map(input => Number(input.value));
    const staffIds = [...$('#teamRegistrationStaff').querySelectorAll('[data-registration-staff]:checked')]
      .map(input => Number(input.value));
    const selectedStaff = state.team.staff.filter(member => staffIds.includes(member.id));
    if (!playerIds.length) return message('#teamEventRegistrationMessage', 'Pilih minimal satu pemain.', true);
    if (!staffIds.length) return message('#teamEventRegistrationMessage', 'Pilih minimal satu pelatih/ofisial.', true);
    if (!staffIds.length) return message('#teamEventRegistrationMessage', 'Pilih minimal satu pelatih/ofisial.', true);
    if (staffIds.length > 2) return message('#teamEventRegistrationMessage', 'Maksimal 2 pelatih/ofisial.', true);
    const button = $('#submitTeamEventRegistration');
    button.disabled = true;
    message('#teamEventRegistrationMessage', '');
    try {
      const result = await request('/api/team/event-registrations', {
        method: 'POST',
        body: JSON.stringify({
          event_id: Number($('#teamRegistrationEvent').value),
          event_category: $('#teamRegistrationCategory').value,
          team_name: $('#teamRegistrationName').value,
          player_ids: playerIds,
          staff_ids: staffIds
        })
      });
      await loadTeam();
      await loadOpenTeamEvents();
      message('#teamEventRegistrationMessage',
        `Pendaftaran ${result.team_name} untuk ${result.event_title} · ${result.event_category} sudah dikirim dan menunggu persetujuan admin. Tim baru masuk ke daftar peserta setelah disetujui.`);
    } catch (error) {
      message('#teamEventRegistrationMessage', error.message, true);
    } finally {
      updateRegistrationReadiness();
    }
  }
  function renderProfile(team) {
    const logo = team.logo_name
      ? `/team-logos/${encodeURIComponent(team.logo_name)}`
      : '/assets/ifl-event-logo.jpeg';
    const players = team.players.length
      ? `<div class="team-player-grid">${team.players.map(player => renderProfilePlayer(player)).join('')}</div>`
      : '<p class="team-profile-empty">Tim ini belum menambahkan pemain.</p>';
    const staff = team.staff.length
      ? `<div class="team-staff-grid">${team.staff.map(renderProfileStaff).join('')}</div>`
      : '<p class="team-profile-empty">Tim ini belum menambahkan ofisial.</p>';
    return `
      <header class="team-profile-cover">
        <img src="${logo}" alt="Logo ${escapeHtml(team.team_name)}">
        <div class="team-profile-identity">
          <p class="eyebrow">IFL EVENT · PROFIL TIM</p>
          <h1>${escapeHtml(team.team_name)}</h1>
          <span class="team-profile-badge">${escapeHtml(team.team_type === 'Klub' ? 'Club' : team.team_type === 'Sekolah' ? 'Student' : (team.team_type || 'Club'))} · FUTSAL</span>
        </div>
      </header>
      <section class="team-profile-stats" aria-label="Statistik tim">
        ${renderProfileStat('<svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"></circle><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2z"></path></svg>', 'PEMAIN', team.players.length)}
        ${renderProfileStat('<svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="3.5"></circle><path d="M2 20v-1.5a7 7 0 0 1 11-5.7A6.5 6.5 0 0 0 12 17v3z"></path><circle cx="17" cy="9" r="3"></circle><path d="M14 14a5.5 5.5 0 0 1 8 4.8V20h-8z"></path></svg>', 'STAF & OFISIAL', team.staff.length)}
        ${renderProfileStat('<svg viewBox="0 0 24 24"><path d="M7 3h10v3h4v3a5 5 0 0 1-5 5h-1a5 5 0 0 1-2 2.8V20h4v2H7v-2h4v-3.2A5 5 0 0 1 9 14H8a5 5 0 0 1-5-5V6h4zm10 5v4a3 3 0 0 0 2-3V8zM5 8v1a3 3 0 0 0 2 3V8z"></path></svg>', 'EVENT', team.event_count)}
      </section>
      <section class="team-profile-roster-section">
        <div class="team-profile-section-heading"><p class="eyebrow">KENALI SKUAD</p><h2>DAFTAR <span>PEMAIN</span></h2></div>
        ${players}
      </section>
      <section class="team-profile-roster-section">
        <div class="team-profile-section-heading"><p class="eyebrow">DI BALIK TIM</p><h2>PELATIH &amp; <span>OFISIAL</span></h2></div>
        ${staff}
      </section>`;
  }
  function renderProfileStat(icon, label, value) {
    return `<article class="team-profile-stat"><span class="team-stat-icon" aria-hidden="true">${icon}</span><strong>${Number(value || 0).toLocaleString('id-ID')}</strong><small>${label}</small></article>`;
  }
  function renderProfilePlayer(player) {
    const verified = Boolean(Number(player.verified));
    const editAllowed = Boolean(Number(state.team?.player_edit_allowed));
    const photo = player.photo_name
      ? `<img src="/api/team/players/${player.id}/photo" alt="Foto ${escapeHtml(player.name)}" loading="lazy">`
      : '<span class="member-no-photo">PEMAIN</span>';
    const editButton = `<button type="button" data-profile-edit-player="${player.id}">${verified && !editAllowed ? 'UBAH NOMOR' : 'EDIT'}</button>`;
    return `<article class="member-card player-member-card team-directory-player team-profile-member-card">
      <button class="team-profile-member-main" type="button" data-profile-player-id="${player.id}" aria-label="Lihat profil ${escapeHtml(player.name)}">
        <div class="member-photo-wrap">
          ${photo}
          <span class="member-number">#${escapeHtml(player.number)}</span>
        </div>
        <div class="member-card-info">
          <b class="member-name" title="${escapeHtml(player.name)}">${escapeHtml(player.name)}</b>
          <div class="player-stats">
            <span>${escapeHtml(player.position || 'Pemain')}</span>
            <span>${player.age == null ? 'UMUR —' : `${Number(player.age)} TAHUN`}</span>
          </div>
          <small class="player-birth-info">${escapeHtml(player.birth_place || 'Tempat lahir belum diisi')} · ${escapeHtml(formatBirthDate(player.birth_date))}</small>
          <small class="player-nik-info">NIK: ${escapeHtml(player.nik || 'Belum diisi')}</small>
          <span class="team-verification-badge${verified ? ' is-verified' : ''}">${verified ? 'TERVERIFIKASI' : 'MENUNGGU VERIFIKASI'}</span>
        </div>
      </button>
      <div class="team-profile-member-actions">
        ${editButton}
        <button type="button" class="delete" data-profile-delete-player="${player.id}">HAPUS</button>
      </div>
    </article>`;
  }
  function renderProfileStaff(member) {
    return `<article class="member-card staff-card team-profile-member-card">
      <button class="team-profile-member-main" type="button" data-profile-edit-staff="${member.id}" aria-label="Edit ${escapeHtml(member.name)}">
        <div class="member-photo-wrap">
          ${member.photo_name
            ? `<img src="/team-logos/${encodeURIComponent(member.photo_name)}" alt="Foto ${escapeHtml(member.name)}">`
            : '<span class="member-no-photo">STAF</span>'}
          <span class="member-number staff-role-badge">${escapeHtml(member.role)}</span>
        </div>
        <div class="member-card-info">
          <b class="member-name" title="${escapeHtml(member.name)}">${escapeHtml(member.name)}</b>
          <div class="player-stats"><span>${escapeHtml(member.position || member.role)}</span></div>
        </div>
      </button>
      <div class="team-profile-member-actions">
        <button type="button" data-profile-edit-staff="${member.id}">EDIT</button>
        <button type="button" class="delete" data-profile-delete-staff="${member.id}">HAPUS</button>
      </div>
    </article>`;
  }
  function showTeamPlayerProfile(playerId) {
    const team = state.team;
    const player = team.players.find(item => Number(item.id) === Number(playerId));
    if (!player) return;
    const verified = Boolean(Number(player.verified));
    $('#teamPlayerProfileContent').innerHTML = `
      <div class="player-profile">
        ${player.photo_name
          ? `<img class="player-profile-photo" src="/api/team/players/${player.id}/photo" alt="Foto ${escapeHtml(player.name)}">`
          : '<div class="player-profile-photo player-profile-placeholder" aria-hidden="true">PEMAIN</div>'}
        <p class="eyebrow">PROFIL PEMAIN · ${escapeHtml(team.team_name)}</p>
        <h2 id="teamPlayerProfileName">${escapeHtml(player.name)}</h2>
        <span class="team-verification-badge${verified ? ' is-verified' : ''}">${verified ? 'TERVERIFIKASI' : 'MENUNGGU VERIFIKASI'}</span>
        <dl class="player-profile-details">
          <div><dt>TIM</dt><dd>${escapeHtml(team.team_name)}</dd></div>
          <div><dt>NOMOR PUNGGUNG</dt><dd>#${escapeHtml(player.number)}</dd></div>
          <div><dt>POSISI</dt><dd>${escapeHtml(player.position || 'Pemain')}</dd></div>
          <div><dt>TEMPAT LAHIR</dt><dd>${escapeHtml(player.birth_place || 'Belum diisi')}</dd></div>
          <div><dt>TANGGAL LAHIR</dt><dd>${escapeHtml(formatBirthDate(player.birth_date))}</dd></div>
          <div><dt>UMUR</dt><dd>${player.age == null ? 'Belum ada tanggal lahir' : `${Number(player.age)} tahun`}</dd></div>
        </dl>
        <p class="player-profile-privacy">NIK hanya dapat dilihat oleh tim pemilik dan admin.</p>
      </div>`;
    $('#teamPlayerProfileDialog').showModal();
  }
  function renderPlayer(player, editable) {
    const verified = Boolean(Number(player.verified));
    const editAllowed = Boolean(Number(state.team?.player_edit_allowed));
    const canEdit = editable && (!verified || editAllowed);
    const photo = player.photo_name
      ? `<img class="team-player-photo" src="/api/team/players/${player.id}/photo" alt="Foto ${escapeHtml(player.name)}" loading="lazy">`
      : '<span class="team-player-photo-placeholder">FOTO<br>BELUM ADA</span>';
    const photoInput = canEdit
      ? `<label class="team-photo-upload">UNGGAH / GANTI FOTO<input type="file" data-player-photo="${player.id}" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"></label>`
      : '';
    const removeButton = editable
      ? `<button class="mini-btn" type="button" data-edit-player="${player.id}" aria-label="${verified && !editAllowed ? 'Ubah nomor punggung' : 'Edit'} ${escapeHtml(player.name)}">${verified && !editAllowed ? 'UBAH NOMOR' : 'EDIT DATA'}</button>
        <button class="mini-btn delete" type="button" data-delete-player="${player.id}" aria-label="Hapus ${escapeHtml(player.name)}">HAPUS PEMAIN</button>`
      : '';
    const birthDate = player.birth_date
      ? new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'long', year: 'numeric' })
        .format(new Date(`${player.birth_date}T00:00:00`))
      : 'Belum diisi';
    return `<details class="team-player-entry">
      <summary><span><strong>#${escapeHtml(player.number)} · ${escapeHtml(player.name)}</strong><small>${escapeHtml(player.position)}</small></span><b class="team-verification-badge${verified ? ' is-verified' : ''}">${verified ? 'TERVERIFIKASI' : 'BELUM VERIF'}</b></summary>
      <div class="team-player-details">
        ${photo}
        <dl><div><dt>Tempat, tanggal lahir</dt><dd>${escapeHtml(player.birth_place || 'Belum diisi')}, ${escapeHtml(birthDate)}</dd></div>
        <div><dt>NIK</dt><dd>${escapeHtml(player.nik || 'Belum diisi')}</dd></div>
        <div><dt>Status</dt><dd>${verified ? 'Terverifikasi admin' : 'Menunggu verifikasi admin'}</dd></div></dl>
        ${photoInput}${removeButton}
      </div>
    </details>`;
  }
  async function loadTeam() {
    state.team = await request('/api/team/me', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    renderTeam();
    await loadTeamPassCards();
  }
  async function authenticate(url, form, messageSelector) {
    const button = $('button[type="submit"]', form);
    if (button) button.disabled = true;
    message(messageSelector, '');
    try {
      const body = Object.fromEntries(new FormData(form).entries());
      const result = await request(url, { method: 'POST', body: JSON.stringify(body) });
      form.reset();
      if (result.team) state.team = result.team;
      else await loadTeam();
      renderTeam();
      window.dispatchEvent(new Event('team-auth-changed'));
    } catch (error) {
      message(messageSelector, error.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  }
  function preparePlayerEdit(player) {
    const verified = Number(player.verified) === 1;
    const editAllowed = Boolean(Number(state.team?.player_edit_allowed));
    const fullyEditable = !verified || editAllowed;
    $('#playerEditId').value = String(player.id);
    $('#playerName').value = player.name;
    $('#playerNumber').value = player.number;
    $('#playerPosition').value = player.position;
    $('#playerBirthPlace').value = player.birth_place;
    $('#playerBirthDate').value = player.birth_date;
    $('#playerNik').value = player.nik;
    ['playerName','playerPosition','playerBirthPlace','playerBirthDate','playerNik','playerPhoto'].forEach(id => {
      $(`#${id}`).disabled = !fullyEditable;
    });
    $('#playerPhoto').required = false;
    $('#playerPhotoHint').textContent = verified && !editAllowed
      ? 'Pemain terverifikasi: hanya nomor punggung yang dapat diubah.'
      : verified && editAllowed
        ? 'Izin edit aktif: data pemain dan foto dapat diperbarui.'
        : 'Opsional saat edit. Jika tidak memilih foto baru, foto saat ini tetap digunakan.';
    $('#playerSubmitButton').textContent = verified && !editAllowed ? 'SIMPAN NOMOR PUNGGUNG' : 'SIMPAN PERUBAHAN';
    $('#cancelPlayerEdit').hidden = false;
  }
  function resetPlayerEditFields() {
    ['playerName','playerPosition','playerBirthPlace','playerBirthDate','playerNik','playerPhoto'].forEach(id => {
      $(`#${id}`).disabled = false;
    });
  }
  $('#teamProfileContent').addEventListener('click', event => {
    const editPlayer = event.target.closest('[data-profile-edit-player]');
    if (editPlayer) {
      const player = state.team.players.find(item => item.id === Number(editPlayer.dataset.profileEditPlayer));
      if (!player) return;
      $('#teamProfileView').hidden = true;
      $('#teamManageView').hidden = false;
      $('#teamManageView').scrollIntoView({ behavior: 'smooth', block: 'start' });
      preparePlayerEdit(player);
      (Number(player.verified) === 1 ? $('#playerNumber') : $('#playerName')).focus();
      return;
    }
    const editStaff = event.target.closest('[data-profile-edit-staff]');
    if (editStaff) {
      const member = state.team.staff.find(item => item.id === Number(editStaff.dataset.profileEditStaff));
      if (!member) return;
      $('#teamProfileView').hidden = true;
      $('#teamManageView').hidden = false;
      $('#teamManageView').scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#staffEditId').value = String(member.id);
      $('#staffName').value = member.name;
      $('#staffRole').value = member.role;
      $('#staffPosition').value = member.position;
      $('#staffSubmitButton').textContent = 'SIMPAN PERUBAHAN';
      $('#cancelStaffEdit').hidden = false;
      $('#staffPhoto').value = '';
      $('#staffPhoto').required = false;
      $('#staffPhotoLabel').textContent = 'FOTO STAF (OPSIONAL)';
      $('#staffPhotoHint').textContent = 'Kosongkan jika tidak ingin mengubah foto. Maksimal 2 MB.';
      $('#staffName').focus();
      return;
    }
    const deletePlayer = event.target.closest('[data-profile-delete-player]');
    if (deletePlayer) {
      const player = state.team.players.find(item => item.id === Number(deletePlayer.dataset.profileDeletePlayer));
      if (player) openDeleteConfirmation('player', player.id, player.name);
      return;
    }
    const deleteStaff = event.target.closest('[data-profile-delete-staff]');
    if (deleteStaff) {
      const member = state.team.staff.find(item => item.id === Number(deleteStaff.dataset.profileDeleteStaff));
      if (member) openDeleteConfirmation('staff', member.id, `${member.role} ${member.name}`);
      return;
    }
    const player = event.target.closest('[data-profile-player-id]');
    if (player) showTeamPlayerProfile(player.dataset.profilePlayerId);
  });
  $('#closeTeamPlayerProfile').addEventListener('click', () => $('#teamPlayerProfileDialog').close());
  $('#teamPlayerProfileDialog').addEventListener('click', event => {
    if (event.target === $('#teamPlayerProfileDialog')) $('#teamPlayerProfileDialog').close();
  });
  $('#closeTeamDeleteConfirm').addEventListener('click', closeDeleteConfirmation);
  $('#cancelTeamDelete').addEventListener('click', closeDeleteConfirmation);
  $('#teamDeleteConfirmDialog').addEventListener('click', event => {
    if (event.target === $('#teamDeleteConfirmDialog')) closeDeleteConfirmation();
  });
  $('#confirmTeamDelete').addEventListener('click', async () => {
    const action = state.deleteAction;
    if (!action) return;
    const button = $('#confirmTeamDelete');
    button.disabled = true;
    try {
      await request(`/api/team/${action.kind === 'player' ? 'players' : 'staff'}/${action.id}`, { method: 'DELETE' });
      if (action.kind === 'player') {
        state.team.players = state.team.players.filter(member => member.id !== action.id);
      } else {
        state.team.staff = state.team.staff.filter(member => member.id !== action.id);
      }
      closeDeleteConfirmation();
      renderTeam();
      await loadTeamPassCards();
    } catch (error) {
      window.alert(error.message);
    } finally {
      button.disabled = false;
    }
  });
  $('#openTeamManage').addEventListener('click', () => {
    $('#teamProfileView').hidden = true;
    $('#teamTournamentView').hidden = true;
    $('#teamManageView').hidden = false;
    $('#teamManageView').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#openTeamRegistration').addEventListener('click', openTeamRegistration);
  $('#backFromTeamRegistration').addEventListener('click', () => {
    $('#teamTournamentView').hidden = true;
    $('#teamProfileView').hidden = false;
    $('#teamProfileView').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#teamEventRegistrationForm').addEventListener('submit', submitTeamRegistration);
  $('#teamRegistrationPlayerSearch').addEventListener('input', () => filterRegistrationChoices('player'));
  $('#teamRegistrationStaffSearch').addEventListener('input', () => filterRegistrationChoices('staff'));
  $('#teamRegistrationName').addEventListener('input', updateRegistrationReadiness);
  $('#teamEventRegistrationForm').addEventListener('change', event => {
    if (event.target.id === 'teamRegistrationEvent') updateRegistrationCategories();
    else if (event.target.id === 'teamRegistrationCategory') renderRegistrationChoices();
    else if (event.target.matches('[data-registration-player]')) {
      const selectedCount = $('#teamRegistrationPlayers').querySelectorAll('[data-registration-player]:checked').length;
      const playerLimit = selectedTeamEvent()?.max_players_per_team || 30;
      if (event.target.checked && selectedCount > playerLimit) {
        event.target.checked = false;
        message('#teamEventRegistrationMessage', `Maksimal ${playerLimit} pemain dapat didaftarkan untuk event ini.`, true);
      } else {
        message('#teamEventRegistrationMessage', '');
      }
      event.target.closest('.team-registration-choice').classList.toggle('is-selected', event.target.checked);
      updateRegistrationSelectionCounts();
    } else if (event.target.matches('[data-registration-staff]')) {
      const selectedCount = $('#teamRegistrationStaff').querySelectorAll('[data-registration-staff]:checked').length;
      if (event.target.checked && selectedCount > 2) {
        event.target.checked = false;
        message('#teamEventRegistrationMessage', 'Maksimal 2 pelatih/ofisial dapat didaftarkan untuk event ini.', true);
      } else {
        message('#teamEventRegistrationMessage', '');
      }
      event.target.closest('.team-registration-choice').classList.toggle('is-selected', event.target.checked);
      updateRegistrationSelectionCounts();
    }
  });
  $('#backToTeamProfile').addEventListener('click', () => {
    $('#teamManageView').hidden = true;
    $('#teamProfileView').hidden = false;
    $('#teamProfileView').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#teamLoginForm').addEventListener('submit', event => {
    event.preventDefault();
    authenticate('/api/team/login', event.currentTarget, '#loginMessage');
  });
  $('#teamLoginForm').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !event.target.matches('input')) return;
    event.preventDefault();
    event.currentTarget.requestSubmit();
  });
  $('#teamProfileForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!validTeamName($('#profileTeamName').value)) {
      return message('#profileMessage', 'Nama tim wajib diisi dan maksimal 100 karakter.', true);
    }
    try {
      const result = await request('/api/team/profile', {
        method: 'PUT',
        body: JSON.stringify({
          team_name: $('#profileTeamName').value,
          team_type: $('#profileTeamType').value
        })
      });
      state.team.team_name = result.team_name;
      state.team.team_type = result.team_type;
      renderTeam();
      await loadTeamPassCards();
      message('#profileMessage', 'Nama tim berhasil diperbarui.');
    } catch (error) {
      message('#profileMessage', error.message, true);
    }
  });
  $('#teamUsernameForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    message('#usernameMessage', '');
    try {
      const result = await request('/api/team/username', {
        method: 'PUT',
        body: JSON.stringify({
          username: $('#profileTeamUsername').value,
          current_password: $('#teamUsernameCurrentPassword').value
        })
      });
      state.team.username = result.username;
      $('#teamUsernameCurrentPassword').value = '';
      $('#profileTeamUsername').value = result.username;
      message('#usernameMessage', 'Username login berhasil diperbarui.');
    } catch (error) {
      message('#usernameMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#teamPasswordForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button[type="submit"]', form);
    if ($('#teamNewPassword').value !== $('#teamConfirmPassword').value) {
      return message('#teamPasswordMessage', 'Konfirmasi password baru tidak sama.', true);
    }
    button.disabled = true;
    message('#teamPasswordMessage', '');
    try {
      const result = await request('/api/team/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: $('#teamCurrentPassword').value,
          new_password: $('#teamNewPassword').value
        })
      });
      form.reset();
      message('#teamPasswordMessage', result.message);
    } catch (error) {
      message('#teamPasswordMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#teamLogoForm').addEventListener('submit', async event => {
    event.preventDefault();
    const file = $('#profileTeamLogo').files[0];
    if (!file) return message('#logoMessage', 'Pilih file logo terlebih dahulu.', true);
    if (!imageTypes.includes(file.type) || file.size > 1024 * 1024) {
      return message('#logoMessage', 'Gunakan logo PNG, JPG, atau WEBP maksimal 1 MB.', true);
    }
    const button = $('button[type="submit"]', event.currentTarget);
    button.disabled = true;
    try {
      const processed = await window.iflImageProcessing.removeBackground(file);
      if (processed.blob.size > 1024 * 1024) {
        throw new Error('Logo hasil pemrosesan melebihi 1 MB. Gunakan gambar yang lebih kecil.');
      }
      const result = await request('/api/team/logo', { method: 'PUT', body: processed.blob });
      state.team.logo_name = result.logo_name;
      $('#profileTeamLogo').value = '';
      renderTeam();
      const status = processed.removed
        ? 'Background polos dihapus otomatis.'
        : processed.backgroundAlreadyTransparent
          ? 'Logo sudah memiliki background transparan.'
          : processed.backgroundDetected
            ? 'Tidak ada background terpisah yang perlu dihapus.'
            : 'Background tidak polos, sehingga dipertahankan agar logo tidak rusak.';
      message('#logoMessage', `Logo tim berhasil diperbarui. ${status}`);
    } catch (error) {
      message('#logoMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#playerForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const editId = $('#playerEditId').value;
    const file = $('#playerPhoto').files[0];
    if (!editId && !file) return message('#playerMessage', 'Pilih foto pemain terlebih dahulu.', true);
    if (file && (!imageTypes.includes(file.type) || file.size > maxPlayerPhotoSize)) {
      return message('#playerMessage', 'Gunakan foto PNG, JPG, atau WEBP maksimal 2 MB.', true);
    }
    const button = $('button[type="submit"]', form);
    button.disabled = true;
    try {
      const result = await request(editId ? `/api/team/players/${editId}` : '/api/team/players', {
        method: editId ? 'PUT' : 'POST',
        body: JSON.stringify({
          name: $('#playerName').value,
          number: $('#playerNumber').value,
          position: $('#playerPosition').value,
          birth_place: $('#playerBirthPlace').value,
          birth_date: $('#playerBirthDate').value,
          nik: $('#playerNik').value
        })
      });
      if (editId) {
        state.team.players = state.team.players.map(player => player.id === result.id ? result : player);
      } else {
        state.team.players.push(result);
      }
      form.reset();
      resetPlayerEditFields();
      renderTeam();
      $('#playerEditId').value = '';
      $('#playerPhoto').required = true;
      $('#playerPhotoHint').textContent = 'PNG, JPG, atau WEBP maksimal 2 MB. Pemain baru otomatis berstatus belum diverifikasi.';
      $('#playerSubmitButton').textContent = '+ TAMBAH PEMAIN';
      $('#cancelPlayerEdit').hidden = true;
      const editedPlayer = editId ? state.team.players.find(player => player.id === result.id) : null;
      message('#playerMessage', editId
        ? (Number(editedPlayer?.verified) === 1
          ? (Number(state.team?.player_edit_allowed) === 1 ? 'Data pemain terverifikasi berhasil diperbarui.' : 'Nomor punggung pemain berhasil diperbarui.')
          : 'Data pemain berhasil diperbarui dan menunggu verifikasi admin.')
        : 'Pemain berhasil ditambahkan. ID Card dibuat otomatis dan tetap privat sampai roster disetujui admin.');
      if (file) {
        try {
          const photo = await request(`/api/team/players/${result.id}/photo`, { method: 'PUT', body: file });
          state.team.players.find(player => player.id === result.id).photo_name = photo.photo_name;
          renderTeam();
          if (!editId) message('#playerMessage', 'Pemain berhasil ditambahkan dan menunggu verifikasi admin.');
        } catch (error) {
          message('#playerMessage', `Data pemain tersimpan, tetapi foto gagal diunggah: ${error.message}. Unggah ulang dari detail pemain.`, true);
        }
      }
      await loadTeamPassCards();
    } catch (error) {
      message('#playerMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#staffForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const editId = $('#staffEditId').value;
    const file = $('#staffPhoto').files[0];
    if (!editId && !file) return message('#staffMessage', 'Pilih foto pelatih/ofisial terlebih dahulu.', true);
    if (file && (!imageTypes.includes(file.type) || file.size > 2 * 1024 * 1024)) {
      return message('#staffMessage', 'Gunakan foto PNG, JPG, atau WEBP maksimal 2 MB.', true);
    }
    const button = $('#staffSubmitButton');
    button.disabled = true;
    try {
      const result = await request(editId ? `/api/team/staff/${editId}` : '/api/team/staff', {
        method: editId ? 'PUT' : 'POST',
        body: JSON.stringify({
          name: $('#staffName').value,
          role: $('#staffRole').value,
          position: $('#staffPosition').value
        })
      });
      const credentialNotice = result.participant_account
        ? ` Login peserta: username ${result.participant_account.username}, password ${result.participant_account.password}. Sampaikan secara pribadi.`
        : '';
      if (editId) {
        state.team.staff = state.team.staff.map(member => member.id === result.id ? result : member);
      } else {
        state.team.staff.push(result);
      }
      if (file) {
        try {
          const photo = await request(`/api/team/staff/${result.id}/photo`, { method: 'PUT', body: file });
          state.team.staff.find(member => member.id === result.id).photo_name = photo.photo_name;
        } catch (error) {
          message('#staffMessage', `Data staf tersimpan, tetapi foto gagal diunggah: ${error.message}. Unggah ulang saat edit.${credentialNotice}`, true);
          renderTeam();
          await loadTeamPassCards();
          return;
        }
      }
      form.reset();
      $('#staffEditId').value = '';
      $('#staffPhoto').required = true;
      $('#staffPhotoLabel').textContent = 'FOTO STAF *';
      $('#staffPhotoHint').textContent = 'PNG, JPG, atau WEBP maksimal 2 MB.';
      $('#staffSubmitButton').textContent = '+ TAMBAH STAF';
      $('#cancelStaffEdit').hidden = true;
      renderTeam();
      await loadTeamPassCards();
      message('#staffMessage', editId
        ? 'Data staf berhasil diperbarui.'
        : `Staf berhasil ditambahkan. ID Card dibuat otomatis dan tetap privat sampai roster disetujui admin.${credentialNotice}`);
    } catch (error) {
      message('#staffMessage', error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $('#cancelPlayerEdit').addEventListener('click', () => {
    $('#playerForm').reset();
    resetPlayerEditFields();
    $('#playerEditId').value = '';
    $('#playerPhoto').required = true;
    $('#playerPhotoHint').textContent = 'PNG, JPG, atau WEBP maksimal 2 MB. Pemain baru otomatis berstatus belum diverifikasi.';
    $('#playerSubmitButton').textContent = '+ TAMBAH PEMAIN';
    $('#cancelPlayerEdit').hidden = true;
    message('#playerMessage', '');
  });
  $('#cancelStaffEdit').addEventListener('click', () => {
    $('#staffForm').reset();
    $('#staffEditId').value = '';
    $('#staffPhoto').required = true;
    $('#staffPhotoLabel').textContent = 'FOTO STAF *';
    $('#staffPhotoHint').textContent = 'PNG, JPG, atau WEBP maksimal 2 MB.';
    $('#staffSubmitButton').textContent = '+ TAMBAH STAF';
    $('#cancelStaffEdit').hidden = true;
    message('#staffMessage', '');
  });
  $('#teamDashboard').addEventListener('click', async event => {
    const editPlayerId = event.target.closest('[data-edit-player]')?.dataset.editPlayer;
    const editStaffId = event.target.closest('[data-edit-staff]')?.dataset.editStaff;
    if (editPlayerId) {
      const player = state.team.players.find(member => member.id === Number(editPlayerId));
      if (!player) return;
      preparePlayerEdit(player);
      $('#playerMessage').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (editStaffId) {
      const member = state.team.staff.find(item => item.id === Number(editStaffId));
      if (!member) return;
      $('#staffEditId').value = String(member.id);
      $('#staffName').value = member.name;
      $('#staffRole').value = member.role;
      $('#staffPosition').value = member.position;
      $('#staffSubmitButton').textContent = 'SIMPAN PERUBAHAN';
      $('#cancelStaffEdit').hidden = false;
      $('#staffPhoto').value = '';
      $('#staffPhoto').required = false;
      $('#staffPhotoLabel').textContent = 'FOTO STAF (OPSIONAL)';
      $('#staffPhotoHint').textContent = 'Kosongkan jika tidak ingin mengubah foto. Maksimal 2 MB.';
      $('#staffMessage').scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const playerId = event.target.closest('[data-delete-player]')?.dataset.deletePlayer;
    const staffId = event.target.closest('[data-delete-staff]')?.dataset.deleteStaff;
    if (!playerId && !staffId) return;
    const kind = playerId ? 'player' : 'staff';
    const id = Number(playerId || staffId);
    const item = kind === 'player'
      ? state.team.players.find(member => member.id === id)
      : state.team.staff.find(member => member.id === id);
    if (item) openDeleteConfirmation(kind, id, kind === 'player' ? item.name : `${item.role} ${item.name}`);
  });
  $('#teamPassSelectAll').addEventListener('change', event => {
    $('#teamPassCardList').querySelectorAll('[data-team-pass-card]').forEach(input => {
      if (!input.disabled) input.checked = event.target.checked;
    });
    updateTeamPassSelection();
  });
  $('#teamPassCardList').addEventListener('change', updateTeamPassSelection);
  $('#teamPassDownloadSelected').addEventListener('click', () => {
    const memberIds = [...$('#teamPassCardList').querySelectorAll('[data-team-pass-card]:checked')]
      .map(input => input.value);
    if (!memberIds.length) return;
    window.open(`/player-pass?batch=${encodeURIComponent(memberIds.join(','))}`, '_blank', 'noopener,noreferrer');
  });
  $('#teamDashboard').addEventListener('change', async event => {
    const input = event.target.closest('[data-player-photo]');
    const file = input?.files[0];
    if (!input || !file) return;
    if (!imageTypes.includes(file.type) || file.size > maxPlayerPhotoSize) {
      input.value = '';
      return message('#playerMessage', 'Gunakan foto PNG, JPG, atau WEBP maksimal 2 MB.', true);
    }
    try {
      const result = await request(`/api/team/players/${input.dataset.playerPhoto}/photo`, {
        method: 'PUT',
        body: file
      });
      const player = state.team.players.find(item => item.id === Number(input.dataset.playerPhoto));
      if (player) player.photo_name = result.photo_name;
      renderTeam();
      await loadTeamPassCards();
      message('#playerMessage', 'Foto pemain berhasil diperbarui.');
    } catch (error) {
      message('#playerMessage', error.message, true);
    }
  });
  $('#year').textContent = new Date().getFullYear();
  $('#teamRetryLoad').addEventListener('click', () => {
    $('#teamRetryLoad').hidden = true;
    $('#teamLoading').textContent = 'Memuat profil tim...';
    loadTeam().catch(showTeamLoadError);
  });
  function showTeamLoadError(error) {
    if (error.status === 401) {
      showAuth('login');
      return;
    }
    $('#teamLoading').textContent = `Profil tim gagal dimuat: ${error.message}`;
    $('#teamRetryLoad').hidden = false;
    console.error('Gagal memuat profil tim:', error);
  }
  loadTeam().catch(showTeamLoadError);
})();
