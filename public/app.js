(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const whatsappUrl = value => {
    const digits = String(value || '').replace(/\D/g, '');
    if (!digits) return '';
    return `https://wa.me/${digits.startsWith('0') ? `62${digits.slice(1)}` : digits}`;
  };
  const formatDate = value => {
    if (!value) return 'Tanggal menyusul';
    const d = new Date(`${value}T00:00:00`);
    if (Number.isNaN(d.getTime())) return value;
    return new Intl.DateTimeFormat('id-ID', { day:'2-digit', month:'short', year:'numeric' }).format(d);
  };
  const cleanDescription = value => String(value || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^[\s*_`#>-]+|[\s*_`#>-]+$/g, '');
  const fallbackData = {
    events: [
      { id: 1, title: 'IFL Open Cup', category: 'Turnamen', location: 'Pontianak', start_date: '2026-11-08', end_date: '2026-11-09', status: 'Akan Datang', description: 'Kompetisi futsal komunitas dan klub lokal dengan format grup dan babak final.' },
      { id: 2, title: 'Proton Academy Showcase', category: 'Academy', location: 'Pontianak', start_date: '2026-11-15', end_date: '2026-11-15', status: 'Akan Datang', description: 'Acara pembinaan skill, latihan terbuka, dan uji kemampuan pemain muda.' }
    ],
    matches: [
      { id: 1, match_date: '2026-11-08', match_time: '18:00', home_team: 'Borneo FC', away_team: 'Pontianak United', home_score: null, away_score: null, venue: 'Lapangan IFL Arena', status: 'Terjadwal', round_name: 'Babak Grup A', event_title: 'IFL Open Cup' },
      { id: 2, match_date: '2026-11-08', match_time: '20:00', home_team: 'Khatulistiwa XI', away_team: 'Proton Academy', home_score: null, away_score: null, venue: 'Lapangan IFL Arena', status: 'Terjadwal', round_name: 'Babak Grup B', event_title: 'IFL Open Cup' },
      { id: 3, match_date: '2026-11-01', match_time: '19:00', home_team: 'IFL All Stars', away_team: 'Pontianak City', home_score: 4, away_score: 2, venue: 'Lapangan IFL Arena', status: 'Selesai', round_name: 'Semifinal', event_title: 'IFL Open Cup' }
    ],
    settings: {
      contact_name: 'Panitia IFL Event',
      contact_phone: '6281234567890',
      contact_phone_2: '',
      contact_email: 'ifl.event@gmail.com',
      venue: 'Pontianak, Kalimantan Barat',
      about: 'IFL Event menghadirkan kompetisi futsal, kegiatan komunitas, expo, dan seminar. Bersama Proton Academy Pontianak, kami mendukung perkembangan talenta futsal dan semangat sportivitas.'
    },
    sponsors: [],
    news: []
  };
  const state = { events: [], matches: [], settings: {}, sponsors: [], news: [] };

  function eventCard(e) {
    const start = formatDate(e.start_date);
    const dateText = e.end_date && e.end_date !== e.start_date ? `${start} — ${formatDate(e.end_date)}` : start;
    const status = e.status || 'Akan Datang';
    const normalizedStatus = status.trim().toLocaleLowerCase('id-ID');
    const registrationOpen = normalizedStatus === 'pendaftaran dibuka';
    const detailUrl = `/event/${encodeURIComponent(e.id)}${normalizedStatus === 'berlangsung' ? '#schedule' : ''}`;
    const categories = Array.isArray(e.categories) ? e.categories : [];
    const description = cleanDescription(e.description);
    const summary = description
      || `${e.category || 'Turnamen'} futsal IFL Event dengan kompetisi resmi, jadwal pertandingan, hasil pertandingan, dan daftar peserta. Ikuti perkembangan setiap kategori melalui halaman resmi event.`;
    const participantCount = Number(e.participant_count) || 0;
    return `<article class="event-card event-card-modern">
      <div class="event-card-cover">
        <div class="event-card-cover-art" aria-hidden="true">
          <span class="event-card-line one"></span>
          <span class="event-card-line two"></span>
          <img src="/assets/ifl-event-logo.jpeg" alt="">
        </div>
        <span class="event-card-status">${registrationOpen ? 'PENDAFTARAN DIBUKA' : escapeHtml(status)}</span>
        <p class="event-card-category">${escapeHtml(e.category || 'TURNAMEN')} · IFL EVENT</p>
        <h3>${escapeHtml(e.title)}</h3>
      </div>
      <div class="event-card-body">
        <p class="event-card-by">BY <strong>IFL EVENT × PROTON ACADEMY PONTIANAK</strong></p>
        <p class="event-card-description">${escapeHtml(summary)}</p>
        <div class="event-card-details">
          <div><span class="event-card-detail-icon" aria-hidden="true">⌖</span><span><small>TANGGAL</small><strong>${escapeHtml(dateText)}</strong></span></div>
          <div><span class="event-card-detail-icon" aria-hidden="true">●</span><span><small>LOKASI</small><strong>${escapeHtml(e.location || 'Pontianak')}</strong></span></div>
        </div>
        ${categories.length ? `<div class="event-card-categories" aria-label="Kategori event">${categories.slice(0, 4).map(category => `<span>${escapeHtml(category)}</span>`).join('')}${categories.length > 4 ? `<span>+${categories.length - 4}</span>` : ''}</div>` : ''}
        <div class="event-card-meta"><span>${participantCount} TIM TERDAFTAR</span><span>${categories.length || 1} KATEGORI</span></div>
        <a class="event-card-action${registrationOpen ? ' registration-open' : ''}" href="${detailUrl}">
          <span>${registrationOpen ? 'DAFTAR EVENT' : 'LIHAT DETAIL EVENT'}</span><b aria-hidden="true">↗</b>
        </a>
      </div>
    </article>`;
  }
  function render() {
    const eventGrid = $('#eventGrid');
    const upcoming = [...state.events].sort((a,b) => a.start_date.localeCompare(b.start_date));
    eventGrid.innerHTML = upcoming.length ? upcoming.map(eventCard).join('') : '<div class="empty-state">Belum ada event yang dipublikasikan. Silakan cek kembali nanti.</div>';
    const sponsors = Array.isArray(state.sponsors) ? state.sponsors : [];
    $('#sponsorGrid').innerHTML = sponsors.length ? sponsors.map(sponsor => `<a class="sponsor-card" href="${escapeHtml(sponsor.link_url)}" target="_blank" rel="noopener noreferrer" aria-label="Kunjungi ${escapeHtml(sponsor.name)}">
      <span class="sponsor-role">${escapeHtml(sponsor.role || sponsor.name)}</span>
      <img src="/team-logos/${encodeURIComponent(sponsor.logo_name)}" alt="Logo ${escapeHtml(sponsor.name)}" loading="lazy">
    </a>`).join('') : '<p class="sponsor-empty">Belum ada sponsor.</p>';
    const news = Array.isArray(state.news) ? state.news.slice(0, 3) : [];
    $('#homeNewsGrid').innerHTML = news.length ? news.map(article => `<article class="news-home-card">
      <a class="news-home-image" href="/berita/${encodeURIComponent(article.slug)}" aria-label="Baca ${escapeHtml(article.title)}">
        ${article.thumbnail
          ? `<img src="/news-images/${encodeURIComponent(article.thumbnail)}" alt="${escapeHtml(article.title)}" loading="lazy">`
          : '<span aria-hidden="true">IFL</span>'}
      </a>
      <div class="news-home-body">
        <div><span>${escapeHtml(article.category)}</span><time>${escapeHtml(formatDate(String(article.published_at||'').slice(0,10)))}</time></div>
        <h3><a href="/berita/${encodeURIComponent(article.slug)}">${escapeHtml(article.title)}</a></h3>
        <p>${escapeHtml(article.excerpt || '')}</p>
        <a class="news-home-read" href="/berita/${encodeURIComponent(article.slug)}">BACA SELENGKAPNYA ↗</a>
      </div>
    </article>`).join('') : '<div class="loading-card">Berita terbaru IFL akan ditampilkan di sini.</div>';
    const s = state.settings;
    $('#contactName').textContent = s.contact_name || 'Panitia IFL Event';
    $('#contactVenue').textContent = s.venue || 'Pontianak, Kalimantan Barat';
    $('#contactPhone').textContent = s.contact_phone || 'Nomor kontak diatur admin';
    const phoneUrl = whatsappUrl(s.contact_phone);
    $('#phoneLink').href = phoneUrl || '#kontak';
    const phoneUrl2 = whatsappUrl(s.contact_phone_2);
    $('#contactPhone2').textContent = s.contact_phone_2 || 'Nomor kontak diatur admin';
    $('#phoneLink2').href = phoneUrl2 || '#kontak';
    $('#phoneLink2').hidden = !phoneUrl2;
    $('#contactEmail').textContent = s.contact_email || 'Belum diatur';
    $('#emailLink').href = s.contact_email ? `mailto:${encodeURIComponent(s.contact_email)}` : '#kontak';
    $('#aboutText').textContent = s.about || 'IFL Event menghadirkan kompetisi futsal dan kegiatan komunitas bersama Proton Academy Pontianak.';
  }
  async function load() {
    try {
      const response = await fetch('/api/public', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Gagal memuat data.');
      Object.assign(state, await response.json());
      render();
    } catch (error) {
      console.warn('Menggunakan data demo GitHub Pages.', error);
      Object.assign(state, fallbackData);
      render();
    }
  }
  $('#year').textContent = new Date().getFullYear();
  load();
})();