(() => {
  const $ = selector => document.querySelector(selector);
  const state = {
    events: [],
    eventId: '',
    category: '',
    leaderboard: [],
    requestId: 0,
    loading: false,
    page: 1
  };
  const firstPageRows = 7;
  const pageSize = 10;

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[character]);
  }

  async function getJson(url) {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Data leaderboard belum dapat dimuat.');
    return data;
  }

  function setStatus(text, className = '') {
    $('#statusText').textContent = text;
    $('#boardStatus').className = `leaderboard-status${className ? ` ${className}` : ''}`;
  }

  function formatPoints(value) {
    const points = Number(value) || 0;
    return new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1
    }).format(points);
  }

  function clearResults(message) {
    $('.leaderboard-hero').classList.remove('is-searching');
    $('.leaderboard-hero').classList.add('is-empty');
    $('#leaderboardPodium').innerHTML = '';
    $('#totalVotesHero').textContent = '0';
    $('#boardContent').innerHTML = `<div class="leaderboard-empty">${escapeHtml(message)}</div>`;
    $('#leaderboardPagination').innerHTML = '';
    $('#leaderboardPagination').hidden = true;
    $('#boardSummary').textContent = '';
  }

  function fillEvents() {
    $('#eventSelect').innerHTML = state.events.length
      ? state.events.map(event => `<option value="${event.id}">${escapeHtml(event.title)}</option>`).join('')
      : '<option value="">Belum ada event</option>';
    $('#eventSelect').disabled = !state.events.length;
    if (!state.events.length) {
      state.eventId = '';
      state.category = '';
      state.leaderboard = [];
      $('#categoryTabs').innerHTML = '';
      setStatus('Belum ada event untuk ditampilkan.');
      clearResults('Leaderboard akan tersedia setelah event memiliki kategori voting.');
      return;
    }

    state.eventId = String(state.events[0].id);
    $('#eventSelect').value = state.eventId;
    selectInitialCategory();
  }

  function selectedEvent() {
    return state.events.find(event => String(event.id) === state.eventId);
  }

  function selectInitialCategory() {
    state.requestId += 1;
    state.loading = false;
    state.page = 1;
    $('#refreshButton').disabled = false;
    const event = selectedEvent();
    const categories = event?.categories || [];
    state.category = categories.length ? categories[0].name : '';
    renderCategoryTabs();
    if (state.category) {
      loadBoard(true);
    } else {
      state.leaderboard = [];
      setStatus('Event ini belum memiliki kategori voting.');
      clearResults('Belum ada kategori voting untuk event ini.');
    }
  }

  function renderCategoryTabs() {
    const categories = selectedEvent()?.categories || [];
    $('#categoryTabs').innerHTML = categories.map((category, index) => `
      <button class="category-tab" type="button" role="tab"
        aria-selected="${category.name === state.category}"
        data-category-index="${index}">
        ${escapeHtml(category.name)}
      </button>`).join('');
  }

  function renderPlayerPhoto(player, className) {
    return `<span class="${className}">${player.photo
      ? `<img src="/team-logos/${encodeURIComponent(player.photo)}" alt="" loading="lazy">`
      : escapeHtml(player.number || '?')}</span>`;
  }

  function renderPodiumCard(player, rank, totalVotes) {
    const points = Number(player.points) || 0;
    const voteShare = totalVotes ? (points / totalVotes) * 100 : 0;
    return `
      <article class="podium-card rank-${rank}">
        <span class="podium-medal" aria-label="Peringkat ${rank}">${rank === 1 ? '♛' : String(rank).padStart(2, '0')}</span>
        ${renderPlayerPhoto(player, 'podium-photo')}
        <strong class="podium-name">${escapeHtml(player.name)}</strong>
        <span class="podium-team">${escapeHtml(player.team)} · #${escapeHtml(player.number)}</span>
        <span class="podium-score">${formatPoints(points)}<small>SUARA</small></span>
        <span class="podium-share">${voteShare.toFixed(1)}% DARI TOTAL SUARA</span>
      </article>`;
  }

  function renderRow(entry, totalVotes, maxPoints) {
    const { player, rank } = entry;
    const points = Number(player.points) || 0;
    const relativeBar = maxPoints ? Math.min(100, (points / maxPoints) * 100) : 0;
    const voteShare = totalVotes ? (points / totalVotes) * 100 : 0;
    return `
      <tr>
        <td><span class="row-rank">${String(rank).padStart(2, '0')}</span></td>
        <td>
          <div class="row-person">
            ${renderPlayerPhoto(player, 'row-photo')}
            <span class="row-player">
              <strong>${escapeHtml(player.name)}</strong>
              <small>#${escapeHtml(player.number)}</small>
            </span>
          </div>
        </td>
        <td class="row-team">${escapeHtml(player.team)}</td>
        <td>
          <div class="row-votes">
            <strong>${formatPoints(points)}</strong>
            <span class="vote-progress" aria-label="${relativeBar.toFixed(0)}% dari suara pemain teratas"><i style="width:${relativeBar.toFixed(1)}%"></i></span>
          </div>
        </td>
        <td><span class="row-share">${voteShare.toFixed(1)}%</span></td>
      </tr>`;
  }

  function renderTable(entries, totalVotes, maxPoints, heading, count) {
    return `
      <div class="leaderboard-list-heading"><span>${heading}</span><span>${count} PEMAIN</span></div>
      <div class="leaderboard-table-wrap">
        <table class="leaderboard-table">
          <thead>
            <tr><th scope="col">RANK</th><th scope="col">PEMAIN</th><th scope="col">TIM</th><th scope="col">TOTAL SUARA</th><th scope="col">BAGIAN</th></tr>
          </thead>
          <tbody>${entries.map(entry => renderRow(entry, totalVotes, maxPoints)).join('')}</tbody>
        </table>
      </div>`;
  }

  function renderPagination(pageCount) {
    const nav = $('#leaderboardPagination');
    if (pageCount <= 1) {
      nav.innerHTML = '';
      nav.hidden = true;
      return;
    }

    const start = Math.max(1, Math.min(state.page - 1, pageCount - 4));
    const end = Math.min(pageCount, start + 4);
    const pages = [];
    if (start > 1) pages.push('<span class="pagination-ellipsis" aria-hidden="true">…</span>');
    for (let page = start; page <= end; page += 1) {
      pages.push(`<button type="button" class="pagination-page${page === state.page ? ' is-current' : ''}" data-page="${page}"${page === state.page ? ' aria-current="page"' : ''}>${page}</button>`);
    }
    if (end < pageCount) pages.push('<span class="pagination-ellipsis" aria-hidden="true">…</span>');
    nav.innerHTML = `
      <button type="button" class="pagination-arrow" data-page="${state.page - 1}" aria-label="Halaman sebelumnya"${state.page === 1 ? ' disabled' : ''}>←</button>
      ${pages.join('')}
      <button type="button" class="pagination-arrow" data-page="${state.page + 1}" aria-label="Halaman berikutnya"${state.page === pageCount ? ' disabled' : ''}>→</button>`;
    nav.hidden = false;
  }

  function renderBoard() {
    const query = $('#playerSearch').value.trim().toLocaleLowerCase('id-ID');
    $('.leaderboard-hero').classList.toggle('is-searching', Boolean(query));
    $('.leaderboard-hero').classList.toggle('is-empty', !state.leaderboard.length);
    const ranked = state.leaderboard.map((player, index) => ({ player, rank: index + 1 }));
    const totalVotes = ranked.reduce((total, entry) => total + (Number(entry.player.points) || 0), 0);
    const filtered = query
      ? ranked.filter(({ player }) => `${player.name} ${player.team}`.toLocaleLowerCase('id-ID').includes(query))
      : ranked;

    $('#totalVotesHero').textContent = formatPoints(totalVotes);
    $('#boardSummary').textContent = `${formatPoints(totalVotes)} TOTAL SUARA · ${ranked.length} PEMAIN`;
    if (!filtered.length) {
      $('#leaderboardPodium').innerHTML = '';
      showEmpty(query ? 'Tidak ada pemain atau tim yang cocok dengan pencarian.' : 'Belum ada vote untuk kategori ini. Jadilah yang pertama memberi dukungan!');
      return;
    }

    const maxPoints = ranked.reduce((maximum, entry) => Math.max(maximum, Number(entry.player.points) || 0), 0);
    let tableEntries;
    let pageCount;
    let heading;

    if (query) {
      $('#leaderboardPodium').innerHTML = '';
      pageCount = Math.ceil(filtered.length / pageSize);
      state.page = Math.min(state.page, pageCount);
      tableEntries = filtered.slice((state.page - 1) * pageSize, state.page * pageSize);
      heading = 'HASIL PENCARIAN';
      $('#boardContent').innerHTML = renderTable(tableEntries, totalVotes, maxPoints, heading, filtered.length);
    } else {
      $('#leaderboardPodium').innerHTML = state.leaderboard
        .slice(0, 3)
        .map((player, index) => renderPodiumCard(player, index + 1, totalVotes))
        .join('');
      const remainder = ranked.slice(3);
      pageCount = remainder.length <= firstPageRows
        ? 1
        : 1 + Math.ceil((remainder.length - firstPageRows) / pageSize);
      state.page = Math.min(state.page, pageCount);
      const start = state.page === 1 ? 0 : firstPageRows + ((state.page - 2) * pageSize);
      const end = state.page === 1 ? firstPageRows : start + pageSize;
      tableEntries = remainder.slice(start, end);
      const firstRank = state.page === 1 ? 4 : start + 4;
      const lastRank = Math.min(firstRank + tableEntries.length - 1, ranked.length);
      heading = `PERINGKAT ${String(firstRank).padStart(2, '0')} — ${String(lastRank).padStart(2, '0')}`;
      $('#boardContent').innerHTML = tableEntries.length
        ? renderTable(tableEntries, totalVotes, maxPoints, heading, remainder.length)
        : '';
    }

    renderPagination(pageCount);
  }

  function showEmpty(text) {
    $('#boardContent').innerHTML = `<div class="leaderboard-empty">${escapeHtml(text)}</div>`;
    $('#leaderboardPagination').innerHTML = '';
    $('#leaderboardPagination').hidden = true;
  }

  async function loadBoard(force = false) {
    if (!state.eventId || !state.category || (state.loading && !force)) return;
    const requestId = ++state.requestId;
    state.loading = true;
    $('#refreshButton').disabled = true;
    const query = new URLSearchParams({
      event_id: state.eventId,
      event_category: state.category
    });

    try {
      const data = await getJson(`/api/voting/category?${query}`);
      if (requestId !== state.requestId) return;
      state.leaderboard = Array.isArray(data.leaderboard) ? data.leaderboard : [];
      state.page = 1;
      setStatus(
        data.is_open
          ? 'VOTING SEDANG BERLANGSUNG · Setiap vote menggunakan 1 poin.'
          : 'VOTING TELAH DITUTUP · Peringkat akhir tetap dapat dilihat.',
        data.is_open ? 'is-open' : 'is-closed'
      );
      renderBoard();
      $('#lastUpdated').textContent = `DIPERBARUI ${new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      })}`;
      $('#lastUpdated').parentElement.classList.add('is-fresh');
    } catch (error) {
      if (requestId !== state.requestId) return;
      setStatus(error.message, 'is-error');
      clearResults('Terjadi kendala saat memuat leaderboard. Tekan REFRESH untuk mencoba lagi.');
    } finally {
      if (requestId === state.requestId) {
        state.loading = false;
        $('#refreshButton').disabled = false;
      }
    }
  }

  $('#eventSelect').addEventListener('change', () => {
    state.eventId = $('#eventSelect').value;
    selectInitialCategory();
  });

  $('#categoryTabs').addEventListener('click', event => {
    const button = event.target.closest('[data-category-index]');
    if (!button) return;
    const category = selectedEvent()?.categories[Number(button.dataset.categoryIndex)];
    if (!category || category.name === state.category) return;
    state.category = category.name;
    state.page = 1;
    renderCategoryTabs();
    loadBoard(true);
  });

  $('#leaderboardPagination').addEventListener('click', event => {
    const button = event.target.closest('[data-page]');
    if (!button || button.disabled) return;
    const page = Number(button.dataset.page);
    if (!Number.isInteger(page) || page < 1 || page === state.page) return;
    state.page = page;
    renderBoard();
  });

  $('#playerSearch').addEventListener('input', () => {
    state.page = 1;
    renderBoard();
  });
  $('#refreshButton').addEventListener('click', () => loadBoard(true));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadBoard(true);
  });

  getJson('/api/voting/catalog')
    .then(data => {
      state.events = Array.isArray(data.events) ? data.events : [];
      fillEvents();
    })
    .catch(error => {
      setStatus(error.message, 'is-error');
      clearResults('Daftar event belum dapat dimuat. Muat ulang halaman untuk mencoba kembali.');
      $('#eventSelect').disabled = true;
    });

  window.setInterval(() => {
    if (document.visibilityState === 'visible') loadBoard();
  }, 30000);
})();
