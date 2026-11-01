(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const icon = name => {
    const paths = {
      calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
      trophy: '<path d="M8 21h8m-4-4v4m-6-17h12v5a6 6 0 0 1-12 0V4Zm0 2H3v2a5 5 0 0 0 5 5m8-7h5v2a5 5 0 0 1-5 5"/>'
    };
    return `<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" focusable="false">${paths[name]}</svg>`;
  };
  const capitalizeWords = value => String(value ?? '').trim().toLocaleLowerCase('id-ID')
    .replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => separator + letter.toLocaleUpperCase('id-ID'));
  const formatDate = value => {
    if (!value) return 'Tanggal menyusul';
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('id-ID', { day:'2-digit', month:'short', year:'numeric' }).format(date);
  };
  const eventId = location.pathname.split('/').filter(Boolean).at(-1);
  let eventCategories = [];
  let matches = [];
  let participants = [];
  let leaderboard = {};
  let selectedCategory = '';
  let selectedDate = 'all';

  function teamIdentity(team, logo) {
    const initials = String(team || '?').trim().split(/\s+/).slice(0, 2).map(word => word[0] || '').join('').toLocaleUpperCase('id-ID');
    return `<span class="team-identity"><span class="team-mark">${escapeHtml(initials)}${logo ? `<img class="team-logo" src="/team-logos/${encodeURIComponent(logo)}" alt="" aria-hidden="true">` : ''}</span><span>${escapeHtml(team)}</span></span>`;
  }
  function rosterSide(team, players = [], officials = []) {
    const playerList = players.length
      ? `<ul>${players.map(player => `<li class="lineup-player">${player.photo ? `<img src="/team-logos/${encodeURIComponent(player.photo)}" alt="">` : ''}<span>${player.number == null ? '' : `<b>#${escapeHtml(player.number)}</b> `}${escapeHtml(player.name)}${player.position ? `<small>${escapeHtml(player.position)}</small>` : ''}</span></li>`).join('')}</ul>`
      : '<p class="roster-empty">Belum ada data pemain.</p>';
    const officialList = officials.length
      ? `<ul>${officials.map(official => `<li class="lineup-player">${official.photo ? `<img src="/team-logos/${encodeURIComponent(official.photo)}" alt="">` : ''}<span>${escapeHtml(official.name)}<small>${escapeHtml(official.role)}${official.position ? ` · ${escapeHtml(official.position)}` : ''}</small></span></li>`).join('')}</ul>`
      : '<p class="roster-empty">Belum ada data ofisial.</p>';
    return `<section class="roster-side"><h4>${escapeHtml(team)}</h4><div class="roster-columns"><div><b>PEMAIN</b>${playerList}</div><div><b>OFISIAL</b>${officialList}</div></div></section>`;
  }
  function matchCard(match) {
    const hasScore = match.home_score !== null && match.home_score !== undefined && match.away_score !== null && match.away_score !== undefined;
    const hasPenaltyScore = match.home_penalty_score !== null && match.home_penalty_score !== undefined &&
      match.away_penalty_score !== null && match.away_penalty_score !== undefined;
    const score = hasScore ? `${Number(match.home_score)} <span class="versus">:</span> ${Number(match.away_score)}` : '<span class="versus">VS</span>';
    const penaltyScore = hasPenaltyScore
      ? `<small class="penalty-score">Penalti ${Number(match.home_penalty_score)} : ${Number(match.away_penalty_score)}</small>`
      : '';
    const homePlayers = match.lineups?.home || [];
    const awayPlayers = match.lineups?.away || [];
    const homeOfficials = match.officials?.home || [];
    const awayOfficials = match.officials?.away || [];
    const hasRoster = homePlayers.length || awayPlayers.length || homeOfficials.length || awayOfficials.length;
    const matchInfo = `${match.event_category ? `${match.event_category} · ` : ''}${match.round_name || 'Pertandingan'}`;
    return `<article class="match-entry">
      <button class="match-row" type="button" data-match-id="${match.id}" aria-label="Detail pertandingan ${escapeHtml(match.home_team)} melawan ${escapeHtml(match.away_team)}">
        <span class="match-date"><span class="match-date-item">${icon('calendar')}<strong>${escapeHtml(formatDate(match.match_date))}</strong></span><span class="match-date-item">${icon('clock')}<span>${escapeHtml(match.match_time || 'Waktu menyusul')}</span></span></span>
        <span><span class="match-main"><span class="team team-home">${teamIdentity(match.home_team,match.home_logo)}</span><span class="score">${score}${penaltyScore}</span><span class="team team-away">${teamIdentity(match.away_team,match.away_logo)}</span></span>
        <span class="match-details"><span class="match-info-line">${icon('trophy')}<span>${escapeHtml(matchInfo)}</span></span>${match.venue ? `<span class="match-info-line">${icon('pin')}<span>${escapeHtml(match.venue)}</span></span>` : ''}</span>
        <span class="match-open-hint">Detail pertandingan ↗</span></span>
        <span class="match-state">${escapeHtml(match.status || (hasScore ? 'Selesai' : 'Terjadwal'))}<small>${escapeHtml(match.round_name || '')}</small></span>
      </button>
      ${hasRoster ? `<details class="match-roster-details"><summary>Lineup & ofisial tim</summary><div class="match-roster-grid">${rosterSide(match.home_team,homePlayers,homeOfficials)}${rosterSide(match.away_team,awayPlayers,awayOfficials)}</div></details>` : ''}
    </article>`;
  }
  function showMatchDetail(matchId) {
    const match = matches.find(item => item.id === Number(matchId));
    if (!match) return;
    const hasScore = match.home_score !== null && match.home_score !== undefined &&
      match.away_score !== null && match.away_score !== undefined;
    const scorers = match.scorers || { home: [], away: [] };
    const cards = match.cards || { home: [], away: [] };
    const matchEvents = [
      ...(scorers.home || []).map(scorer => ({ ...scorer, kind: 'goal', side: 'home' })),
      ...(scorers.away || []).map(scorer => ({ ...scorer, kind: 'goal', side: 'away' })),
      ...(cards.home || []).map(card => ({ ...card, kind: 'card', side: 'home' })),
      ...(cards.away || []).map(card => ({ ...card, kind: 'card', side: 'away' }))
    ];
    const renderEventRows = events => events.sort((a, b) => {
      const minuteA = a.minute == null ? Number.POSITIVE_INFINITY : Number(a.minute);
      const minuteB = b.minute == null ? Number.POSITIVE_INFINITY : Number(b.minute);
      return minuteA - minuteB;
    }).map(event => {
      const isGoal = event.kind === 'goal';
      const goals = Math.max(0, Math.min(99, Number(event.goals) || 0));
      const icon = isGoal
        ? `<span class="match-goal-icons" role="img" aria-label="${goals} gol">${Array.from({ length: goals }, () => '<span aria-hidden="true">⚽</span>').join('')}</span>`
        : `<svg class="match-card-icon ${event.type === 'red' ? 'red' : 'yellow'}" role="img" aria-label="${event.type === 'red' ? 'Kartu merah' : 'Kartu kuning'}" viewBox="0 0 12 18" focusable="false"><rect x="1" y="1" width="10" height="16" rx="1.5"></rect></svg>`;
      const playerEvent = `<div class="match-timeline-event${isGoal ? ' goal' : ' card'}">
        ${icon}
        <span class="match-timeline-player">${escapeHtml(event.name)}<small>${event.number == null ? '' : `#${escapeHtml(event.number)}`}</small></span>
      </div>`;
      return `<div class="match-timeline-row">
        <div class="match-timeline-side home">${event.side === 'home' ? playerEvent : ''}</div>
        <span class="match-timeline-node">${event.minute == null ? '' : `${escapeHtml(event.minute)}'`}</span>
        <div class="match-timeline-side away">${event.side === 'away' ? playerEvent : ''}</div>
      </div>`;
    }).join('');
    const firstHalfEvents = matchEvents.filter(event => event.half !== 'second');
    const secondHalfEvents = matchEvents.filter(event => event.half === 'second');
    const eventRows = matchEvents.length
      ? `<section class="match-period"><h3>Babak 1</h3>${renderEventRows(firstHalfEvents)}</section>
        <section class="match-period"><h3>Babak 2</h3>${renderEventRows(secondHalfEvents)}</section>`
      : '<p class="match-timeline-empty">Belum ada pencetak gol atau kartu yang tercatat.</p>';
    const manOfMatch = match.man_of_match;
    $('#matchDetailContent').innerHTML = `
      <p class="eyebrow">${escapeHtml(match.event_category || match.event_title || 'DETAIL PERTANDINGAN')}</p>
      <div class="match-detail-meta">
        <span>${icon('calendar')}<span>${escapeHtml(formatDate(match.match_date))}</span></span>
        <span>${icon('clock')}<span>${escapeHtml(match.match_time || 'Waktu menyusul')}</span></span>
        ${match.venue ? `<span>${icon('pin')}<span>${escapeHtml(match.venue)}</span></span>` : ''}
      </div>
      <div class="match-detail-scoreboard">
        <div>${teamIdentity(match.home_team,match.home_logo)}</div>
        <strong>${hasScore ? `${Number(match.home_score)} <span>:</span> ${Number(match.away_score)}` : 'VS'}</strong>
        <div>${teamIdentity(match.away_team,match.away_logo)}</div>
      </div>
      ${manOfMatch ? `<div class="match-man-of-match">
        ${manOfMatch.photo ? `<img src="/team-logos/${encodeURIComponent(manOfMatch.photo)}" alt="Foto ${escapeHtml(manOfMatch.name)}">` : '<span class="match-man-of-match-placeholder" aria-hidden="true">MOTM</span>'}
        <div><small>MAN OF THE MATCH</small><strong>${escapeHtml(manOfMatch.name)}${manOfMatch.number == null ? '' : ` <span>#${escapeHtml(manOfMatch.number)}</span>`}</strong></div>
      </div>` : ''}
      <p class="match-detail-status">${escapeHtml(match.status || (hasScore ? 'Selesai' : 'Terjadwal'))}${match.round_name ? ` · ${escapeHtml(match.round_name)}` : ''}</p>
      <div class="match-timeline" aria-label="Detail gol dan kartu">
        ${eventRows}
      </div>
      <div class="match-timeline-legend">
        <span><b class="match-goal-icons" aria-hidden="true">⚽</b> Gol</span>
        <span><b class="match-card-icon yellow" aria-hidden="true"></b> Kartu kuning</span>
        <span><b class="match-card-icon red" aria-hidden="true"></b> Kartu merah</span>
      </div>`;
    $('#matchDetailDialog').showModal();
  }
  function groupedMatches(items, renderCard, cardContainerClass, descending = false) {
    const days = new Map();
    items.forEach(match => {
      const date = match.match_date || '';
      const category = String(match.event_category || '').trim() || 'Kategori umum';
      if (!days.has(date)) days.set(date, new Map());
      const categories = days.get(date);
      if (!categories.has(category)) categories.set(category, []);
      categories.get(category).push(match);
    });
    return [...days.entries()]
      .sort(([dateA], [dateB]) => dateA.localeCompare(dateB) * (descending ? -1 : 1))
      .map(([date, categories]) => `<section class="match-day-group">
        <h3 class="match-group-date">${escapeHtml(formatDate(date))}</h3>
        ${[...categories.entries()].sort(([categoryA], [categoryB]) => categoryA.localeCompare(categoryB, 'id'))
          .map(([category, grouped]) => `<section class="match-category-group">
            <h4 class="match-group-category">${escapeHtml(category)}</h4>
            <div class="${cardContainerClass}">${grouped.map(renderCard).join('')}</div>
          </section>`).join('')}
      </section>`).join('');
  }
  function render() {
    const categoryMatches = matches.filter(match => !selectedCategory || match.event_category === selectedCategory);
    renderDateFilters(categoryMatches);
    const filtered = categoryMatches.filter(match => selectedDate === 'all' || match.match_date === selectedDate)
      .sort((a,b) => (a.match_date+a.match_time).localeCompare(b.match_date+b.match_time));
    $('#matchSummary').textContent = `${filtered.length} pertandingan${selectedCategory ? ` · ${selectedCategory}` : ''}${selectedDate !== 'all' ? ` · ${formatDate(selectedDate)}` : ''}`;
    $('#matchList').innerHTML = filtered.length
      ? groupedMatches(filtered, matchCard, 'match-category-matches')
      : '<div class="empty-state">Belum ada jadwal pertandingan pada kategori ini.</div>';
    $$('.team-logo').forEach(image => image.addEventListener('error', () => image.hidden = true, { once: true }));
    renderParticipants();
    renderLeaderboard();
  }
  function renderCategories() {
    const buttons = eventCategories.map(category => `<button class="filter${category === selectedCategory ? ' active' : ''}" type="button" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join('');
    ['#eventCategoryFilters', '#participantCategoryFilters', '#leaderboardCategoryFilters']
      .forEach(selector => {
        $(selector).innerHTML = buttons;
        $(selector).hidden = !eventCategories.length;
      });
  }
  function renderDateFilters(items) {
    const dates = [...new Set(items.map(match => match.match_date).filter(Boolean))].sort();
    if (selectedDate !== 'all' && !dates.includes(selectedDate)) selectedDate = 'all';
    const options = [{ value: 'all', label: 'Semua tanggal' }, ...dates.map(date => ({ value: date, label: formatDate(date) }))];
    $('#scheduleDateFilters').innerHTML = options.map(option =>
      `<button class="filter${option.value === selectedDate ? ' active' : ''}" type="button" data-match-date="${escapeHtml(option.value)}">${escapeHtml(option.label)}</button>`
    ).join('');
    $('#scheduleDateFilters').hidden = !dates.length;
  }
  function renderParticipants() {
    const filtered = participants.filter(team => !selectedCategory || team.event_category === selectedCategory);
    $('#participantList').innerHTML = filtered.length ? filtered.map(team => `
      <button class="participant-card" type="button" data-team-id="${team.id}">
        <span class="participant-logo">${team.logo ? `<img src="/team-logos/${encodeURIComponent(team.logo)}" alt="">` : escapeHtml(team.name.slice(0, 2).toUpperCase())}</span>
        <span><small>${escapeHtml(team.event_category || 'Kategori umum')}</small><b>${escapeHtml(team.name)}</b><em>${team.players.length} pemain · ${team.staff.length} pelatih/ofisial</em></span>
        <strong>LIHAT TIM ↗</strong>
      </button>`).join('') : '<div class="empty-state">Belum ada tim peserta untuk kategori ini.</div>';
  }
  function renderLeaderboard() {
    const rows = selectedCategory ? leaderboard[selectedCategory] || [] :
      Object.values(leaderboard).flat().sort((a, b) => Number(b.goals) - Number(a.goals));
    const podium = rows.slice(0, 3).map((row, index) => ({ row, rank: index + 1 }));
    $('#leaderboardPodium').innerHTML = podium.length ? podium.map(({ row, rank }) => `
      <article class="leaderboard-podium-card podium-place-${rank}">
        <strong class="podium-rank">${rank}</strong>
        <span class="podium-player-photo">${row.photo ? `<img src="/team-logos/${encodeURIComponent(row.photo)}" alt="Foto ${escapeHtml(row.name)}">` : '⚽'}</span>
        <b class="podium-player-name">${escapeHtml(row.name)}</b>
        <small class="podium-team-name">${escapeHtml(row.team)}</small>
        <strong class="podium-goals">${Number(row.goals)} <small>GOL</small></strong>
      </article>`).join('') : '';
    $('#leaderboardList').innerHTML = rows.length > 3 ? rows.slice(3).map((row, index) => `
      <article class="leaderboard-row">
        <strong class="leaderboard-rank">${String(index + 4).padStart(2, '0')}</strong>
        <span class="leaderboard-player-photo">${row.photo ? `<img src="/team-logos/${encodeURIComponent(row.photo)}" alt="Foto ${escapeHtml(row.name)}">` : '⚽'}</span>
        <span class="leaderboard-player"><b>${escapeHtml(row.name)}</b><small class="leaderboard-team">${row.team_logo ? `<img src="/team-logos/${encodeURIComponent(row.team_logo)}" alt="">` : ''}<span>${escapeHtml(row.team)}</span></small><small>${escapeHtml(selectedCategory || row.event_category || '')}</small></span>
        <strong class="leaderboard-goals">${Number(row.goals)}<small>GOL</small></strong>
      </article>`).join('') : rows.length ? '' : '<div class="empty-state">Belum ada pencetak gol tercatat pada pertandingan selesai.</div>';
  }
  function activateView(view) {
    const activeTab = $(`.event-tab[data-view="${view}"]`);
    if (!activeTab) return;
    $$('.event-tab').forEach(tab => {
      const active = tab === activeTab;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    $$('.event-feature-panel').forEach(panel => {
      panel.hidden = panel.id !== view;
    });
  }
  function showTeamRoster(teamId) {
    const team = participants.find(item => item.id === Number(teamId));
    if (!team) return;
    const playerCards = team.players.length ? team.players.map(player => `
      <article class="member-card">
        ${player.photo ? `<img src="/team-logos/${encodeURIComponent(player.photo)}" alt="Foto ${escapeHtml(player.name)}">` : '<span class="member-no-photo">PEMAIN</span>'}
        <b>Nama: ${escapeHtml(capitalizeWords(player.name))}</b><small>No punggung: ${escapeHtml(player.number)}</small><small>Posisi: ${escapeHtml(capitalizeWords(player.position))}</small>
      </article>`).join('') : '<p class="roster-empty">Data pemain belum tersedia.</p>';
    const staffCards = team.staff.length ? team.staff.map(member => `
      <article class="member-card staff-card">
        ${member.photo ? `<img src="/team-logos/${encodeURIComponent(member.photo)}" alt="Foto ${escapeHtml(member.name)}">` : '<span class="member-no-photo">OFISIAL</span>'}
        <b>Nama: ${escapeHtml(capitalizeWords(member.name))}</b><small class="member-role">${escapeHtml(capitalizeWords(member.role))}</small>
      </article>`).join('') : '<p class="roster-empty">Data pelatih/ofisial belum tersedia.</p>';
    $('#teamRosterContent').innerHTML = `
      <p class="eyebrow">${escapeHtml(team.event_category || 'PESERTA EVENT')}</p>
      <div class="team-roster-heading">${team.logo ? `<img src="/team-logos/${encodeURIComponent(team.logo)}" alt="">` : ''}
        <div><h2 id="teamRosterTitle">${escapeHtml(team.name)}</h2><p>Skuad dan ofisial resmi</p></div>
      </div>
      <h3>PEMAIN</h3><div class="member-grid">${playerCards}</div>
      <h3>PELATIH & OFISIAL</h3><div class="member-grid staff-grid">${staffCards}</div>`;
    $('#teamRosterDialog').showModal();
  }
  async function load() {
    if (!/^\d+$/.test(eventId || '')) {
      $('#eventTitle').textContent = 'Event tidak ditemukan';
      $('#eventDescription').textContent = 'ID event tidak valid.';
      $('#matchList').innerHTML = '';
      return;
    }
    try {
      const response = await fetch(`/api/public/events/${encodeURIComponent(eventId)}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(response.status === 404 ? 'Event tidak ditemukan.' : 'Gagal memuat detail event.');
      const data = await response.json();
      const event = data.event;
      eventCategories = event.categories || [];
      selectedCategory = eventCategories[0] || '';
      matches = data.matches || [];
      participants = data.participants || [];
      leaderboard = data.leaderboard || {};
      $('#eventType').textContent = event.category || 'TURNAMEN';
      $('#eventTitle').textContent = event.title;
      $('#eventDescription').textContent = event.description || 'Ikuti jadwal dan hasil pertandingan resmi pada event ini.';
      const dates = event.end_date && event.end_date !== event.start_date
        ? `${formatDate(event.start_date)} — ${formatDate(event.end_date)}`
        : formatDate(event.start_date);
      $('#eventDates').innerHTML = `${icon('calendar')}<span>${escapeHtml(dates)}</span>`;
      $('#eventLocation').innerHTML = `${icon('pin')}<span>${escapeHtml(event.location || 'Pontianak')}</span>`;
      $('#eventStatus').textContent = event.status || 'Akan Datang';
      document.title = `${event.title} — Jadwal & Hasil | IFL Event`;
      renderCategories();
      render();
    } catch (error) {
      $('#eventTitle').textContent = 'Event tidak tersedia';
      $('#eventDescription').textContent = error.message;
      $('#matchList').innerHTML = '<div class="empty-state">Silakan kembali ke daftar event.</div>';
    }
  }
  document.addEventListener('click', event => {
    const matchButton = event.target.closest('[data-match-id]');
    if (matchButton) {
      showMatchDetail(matchButton.dataset.matchId);
      return;
    }
    const button = event.target.closest('[data-category]');
    if (button) {
      selectedCategory = button.dataset.category;
      selectedDate = 'all';
      renderCategories();
      render();
      return;
    }
    const dateButton = event.target.closest('[data-match-date]');
    if (dateButton) {
      selectedDate = dateButton.dataset.matchDate;
      render();
    }
  });
  const viewTabs = $$('.event-tab');
  viewTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateView(tab.dataset.view));
    tab.addEventListener('keydown', event => {
      let nextIndex;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % viewTabs.length;
      if (event.key === 'ArrowLeft') nextIndex = (index - 1 + viewTabs.length) % viewTabs.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = viewTabs.length - 1;
      if (nextIndex === undefined) return;
      event.preventDefault();
      viewTabs[nextIndex].focus();
      activateView(viewTabs[nextIndex].dataset.view);
    });
  });
  $('#participantList').addEventListener('click', event => {
    const card = event.target.closest('[data-team-id]');
    if (card) showTeamRoster(card.dataset.teamId);
  });
  $('#closeTeamRoster').addEventListener('click', () => $('#teamRosterDialog').close());
  $('#teamRosterDialog').addEventListener('click', event => {
    if (event.target === $('#teamRosterDialog')) $('#teamRosterDialog').close();
  });
  $('#closeMatchDetail').addEventListener('click', () => $('#matchDetailDialog').close());
  $('#matchDetailDialog').addEventListener('click', event => {
    if (event.target === $('#matchDetailDialog')) $('#matchDetailDialog').close();
  });
  $('#year').textContent = new Date().getFullYear();
  load();
})();
