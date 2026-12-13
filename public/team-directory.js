(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const initials = value => String(value || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toLocaleUpperCase('id-ID');
  const formatBirthDate = value => {
    const date = new Date(`${value || ''}T00:00:00`);
    return value && Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }).format(date)
      : 'Tanggal lahir belum diisi';
  };
  let teams = [];
  let activeTeamType = 'Club';
  const normalizeTeamType = teamType => teamType === 'Klub' ? 'Club'
    : teamType === 'Sekolah' ? 'Student'
    : (teamType || 'Club');

  function renderTeamCard(team) {
    return `
      <article class="team-public-card" id="team-${team.id}" data-open-team="${team.id}" role="link" tabindex="0" aria-label="Lihat profil tim ${escapeHtml(team.team_name)}">
        <header class="team-public-header">
          <img src="${team.logo_name ? `/team-logos/${encodeURIComponent(team.logo_name)}` : '/assets/ifl-event-logo.jpeg'}" alt="Logo ${escapeHtml(team.team_name)}" loading="lazy">
          <div class="team-public-summary">
            <h2>${escapeHtml(team.team_name)}</h2>
            <small>${escapeHtml(normalizeTeamType(team.team_type))} · FUTSAL</small>
            <div class="team-count-chips">
              <span class="team-count-chip"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7" r="4"></circle><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2z"></path></svg>${team.players.length} pemain</span>
              <span class="team-count-chip"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="7" r="3.5"></circle><path d="M2 20v-1.5a7 7 0 0 1 11-5.7A6.5 6.5 0 0 0 12 17v3z"></path><circle cx="17" cy="9" r="3"></circle><path d="M14 14a5.5 5.5 0 0 1 8 4.8V20h-8z"></path></svg>${team.staff.length} ofisial</span>
            </div>
          </div>
          <span class="team-card-mark" aria-label="Urutan tim">${teams.indexOf(team) + 1}</span>
        </header>
        <span class="team-info-button" aria-hidden="true">i</span>
      </article>`;
  }

  function renderTeams() {
    const query = $('#teamSearch').value.trim().toLocaleLowerCase('id-ID');
    const categoryTeams = teams.filter(team => normalizeTeamType(team.team_type) === activeTeamType);
    const visibleTeams = categoryTeams.filter(team => team.team_name.toLocaleLowerCase('id-ID').includes(query));
    if (!teams.length) {
      $('#teamDirectory').innerHTML = '<div class="empty-state">Belum ada tim yang membuat akun. Jadilah tim pertama yang bergabung.</div>';
      return;
    }
    if (!categoryTeams.length) {
      $('#teamDirectory').innerHTML = `<div class="empty-state">Belum ada tim kategori ${activeTeamType}.</div>`;
      return;
    }
    if (!visibleTeams.length) {
      $('#teamDirectory').innerHTML = `<div class="empty-state">Tidak ada tim kategori ${activeTeamType} yang cocok dengan pencarian.</div>`;
      return;
    }
    $('#teamDirectory').innerHTML = visibleTeams.map(renderTeamCard).join('');
  }

  function updateTeamTypeCounts() {
    for (const type of ['Club', 'Student']) {
      $(`[data-team-type="${type}"] .team-directory-type-count`).textContent =
        teams.filter(team => normalizeTeamType(team.team_type) === type).length.toLocaleString('id-ID');
    }
  }

  function statCard(icon, label, value) {
    return `<article class="team-profile-stat"><span class="team-stat-icon" aria-hidden="true">${icon}</span><strong>${Number(value || 0).toLocaleString('id-ID')}</strong><small>${label}</small></article>`;
  }

  function renderPlayer(player) {
    const verified = Boolean(Number(player.verified));
    return `<button class="member-card player-member-card team-directory-player" type="button" data-player-id="${player.id}" aria-label="Lihat profil ${escapeHtml(player.name)}">
      <div class="member-photo-wrap">
        ${player.photo_name
          ? `<img src="/team-logos/${encodeURIComponent(player.photo_name)}" alt="Foto ${escapeHtml(player.name)}" loading="lazy">`
          : '<span class="member-no-photo">PEMAIN</span>'}
        <span class="member-number">#${escapeHtml(player.number)}</span>
      </div>
      <div class="member-card-info">
        <b class="member-name" title="${escapeHtml(player.name)}">${escapeHtml(player.name)}</b>
        <div class="player-stats">
          <span>${escapeHtml(player.position || 'Pemain')}</span>
          <span>${player.age == null ? 'UMUR —' : `${Number(player.age)} TAHUN`}</span>
        </div>
        <small class="player-birth-info">${escapeHtml(player.birth_place || 'Tempat lahir belum diisi')} · ${escapeHtml(formatBirthDate(player.birth_date))}</small>
        <span class="team-verification-badge${verified ? ' is-verified' : ''}">${verified ? 'TERVERIFIKASI' : 'MENUNGGU VERIFIKASI'}</span>
      </div>
    </button>`;
  }

  function renderStaff(member) {
    return `<article class="member-card staff-card team-staff-card">
      <div class="member-photo-wrap">
        ${member.photo_name
          ? `<img src="/team-logos/${encodeURIComponent(member.photo_name)}" alt="Foto ${escapeHtml(member.name)}" loading="lazy">`
          : '<span class="member-no-photo">STAF</span>'}
        <span class="member-number staff-role-badge">${escapeHtml(member.role)}</span>
      </div>
      <div class="member-card-info">
        <b class="member-name" title="${escapeHtml(member.name)}">${escapeHtml(member.name)}</b>
        <div class="player-stats"><span>${escapeHtml(member.position || member.role)}</span></div>
      </div>
    </article>`;
  }

  function renderProfile(team) {
    const logo = team.logo_name
      ? `/team-logos/${encodeURIComponent(team.logo_name)}`
      : '/assets/ifl-event-logo.jpeg';
    const players = team.players.length
      ? `<div class="team-player-grid">${team.players.map(renderPlayer).join('')}</div>`
      : '<p class="team-profile-empty">Tim ini belum menambahkan pemain.</p>';
    const staff = team.staff.length
      ? `<div class="team-staff-grid">${team.staff.map(renderStaff).join('')}</div>`
      : '<p class="team-profile-empty">Tim ini belum menambahkan ofisial.</p>';

    $('#teamProfileView').innerHTML = `
      <button class="team-profile-back" id="backToTeams" type="button">← KEMBALI KE DAFTAR TIM</button>
      <header class="team-profile-cover">
        <img src="${logo}" alt="Logo ${escapeHtml(team.team_name)}">
        <div class="team-profile-identity">
          <p class="eyebrow">IFL EVENT · PROFIL TIM</p>
          <h1>${escapeHtml(team.team_name)}</h1>
          <span class="team-profile-badge">${escapeHtml(normalizeTeamType(team.team_type))} · FUTSAL</span>
        </div>
      </header>
      <section class="team-profile-stats" aria-label="Statistik tim">
        ${statCard('<svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="4"></circle><path d="M4.5 21v-2a7.5 7.5 0 0 1 15 0v2z"></path></svg>', 'PEMAIN', team.players.length)}
        ${statCard('<svg viewBox="0 0 24 24"><circle cx="9" cy="7" r="3.5"></circle><path d="M2 20v-1.5a7 7 0 0 1 11-5.7A6.5 6.5 0 0 0 12 17v3z"></path><circle cx="17" cy="9" r="3"></circle><path d="M14 14a5.5 5.5 0 0 1 8 4.8V20h-8z"></path></svg>', 'STAF & OFISIAL', team.staff.length)}
        ${statCard('<svg viewBox="0 0 24 24"><path d="M7 3h10v3h4v3a5 5 0 0 1-5 5h-1a5 5 0 0 1-2 2.8V20h4v2H7v-2h4v-3.2A5 5 0 0 1 9 14H8a5 5 0 0 1-5-5V6h4zm10 5v4a3 3 0 0 0 2-3V8zM5 8v1a3 3 0 0 0 2 3V8z"></path></svg>', 'EVENT', team.event_count)}
      </section>
      <section class="team-profile-roster-section">
        <div class="team-profile-section-heading"><p class="eyebrow">KENALI SKUAD</p><h2>DAFTAR <span>PEMAIN</span></h2></div>
        ${players}
      </section>
      <section class="team-profile-roster-section">
        <div class="team-profile-section-heading"><p class="eyebrow">DI BALIK TIM</p><h2>PELATIH &amp; <span>OFISIAL</span></h2></div>
        ${staff}
      </section>`;

    $('#backToTeams').addEventListener('click', () => {
      window.location.hash = '';
    });
  }

  function showPlayerProfile(playerId) {
    const team = teams.find(item => item.players.some(player => Number(player.id) === Number(playerId)));
    const player = team?.players.find(item => Number(item.id) === Number(playerId));
    if (!team || !player) return;
    const verified = Boolean(Number(player.verified));
    $('#playerProfileContent').innerHTML = `
      <div class="player-profile">
        ${player.photo_name
          ? `<img class="player-profile-photo" src="/team-logos/${encodeURIComponent(player.photo_name)}" alt="Foto ${escapeHtml(player.name)}">`
          : '<div class="player-profile-photo player-profile-placeholder" aria-hidden="true">PEMAIN</div>'}
        <p class="eyebrow">PROFIL PEMAIN · ${escapeHtml(team.team_name)}</p>
        <h2 id="playerProfileName">${escapeHtml(player.name)}</h2>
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
    $('#playerProfileDialog').showModal();
  }

  function renderRoute() {
    const match = location.hash.match(/^#team-(\d+)$/);
    const team = match && teams.find(item => item.id === Number(match[1]));
    $('#teamDirectoryView').hidden = Boolean(team);
    $('#teamProfileView').hidden = !team;
    if (team) {
      renderProfile(team);
      window.scrollTo(0, 0);
    }
  }

  function openTeam(card) {
    window.location.hash = `team-${card.dataset.openTeam}`;
  }

  $('#teamDirectory').addEventListener('click', event => {
    const card = event.target.closest('[data-open-team]');
    if (card) openTeam(card);
  });
  $('#teamDirectory').addEventListener('keydown', event => {
    if (!['Enter', ' '].includes(event.key)) return;
    const card = event.target.closest('[data-open-team]');
    if (!card) return;
    event.preventDefault();
    openTeam(card);
  });
  $('.team-directory-type-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-team-type]');
    if (!button) return;
    activeTeamType = button.dataset.teamType;
    $('.team-directory-type-tabs').querySelectorAll('[data-team-type]').forEach(tab => {
      const selected = tab === button;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-pressed', String(selected));
    });
    renderTeams();
  });
  $('#teamProfileView').addEventListener('click', event => {
    const player = event.target.closest('[data-player-id]');
    if (player) showPlayerProfile(player.dataset.playerId);
  });
  $('#closePlayerProfile').addEventListener('click', () => $('#playerProfileDialog').close());
  $('#playerProfileDialog').addEventListener('click', event => {
    if (event.target === $('#playerProfileDialog')) $('#playerProfileDialog').close();
  });
  window.addEventListener('hashchange', renderRoute);

  async function loadTeams() {
    const response = await fetch('/api/public/teams', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Gagal memuat daftar tim.');
    teams = data;
    updateTeamTypeCounts();
    $('#directoryCount').textContent = teams.length.toLocaleString('id-ID');
    $('#memberCount').textContent = teams.reduce((count, team) => count + team.players.length + team.staff.length, 0).toLocaleString('id-ID');
    renderTeams();
    renderRoute();
  }
  $('#year').textContent = new Date().getFullYear();
  $('#teamSearch').addEventListener('input', renderTeams);
  loadTeams().catch(error => {
    $('#teamDirectory').innerHTML = `<p class="team-list-empty error">${escapeHtml(error.message)}</p>`;
  });
})();
