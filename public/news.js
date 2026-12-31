(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const imageUrl = name => name ? `/news-images/${encodeURIComponent(name)}` : '';
  const formatDate = value => {
    if (!value) return 'Tanggal menyusul';
    const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? String(value)
      : new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'long', year: 'numeric' }).format(date);
  };
  const state = { page: 1, category: '', search: '', totalPages: 0 };
  const newsLink = article => `/berita/${encodeURIComponent(article.slug)}`;
  const imageMarkup = (name, title, className = '') => name
    ? `<img class="${className}" src="${imageUrl(name)}" alt="${escapeHtml(title)}" loading="lazy">`
    : `<span class="news-image-placeholder ${className}" aria-label="Gambar berita IFL">IFL</span>`;
  function articleCard(article) {
    return `<article class="news-card">
      <a class="news-card-image" href="${newsLink(article)}" aria-label="Baca ${escapeHtml(article.title)}">${imageMarkup(article.thumbnail, article.title)}</a>
      <div class="news-card-body">
        <div class="news-card-meta"><span class="news-category-badge">${escapeHtml(article.category)}</span><time class="news-date">${escapeHtml(formatDate(article.published_at))}</time></div>
        <h3><a href="${newsLink(article)}">${escapeHtml(article.title)}</a></h3>
        <p>${escapeHtml(article.excerpt || '')}</p>
        <div class="news-card-footer"><span>${Number(article.views) || 0} PEMBACA</span><a href="${newsLink(article)}">BACA BERITA ↗</a></div>
      </div>
    </article>`;
  }
  function renderFeatured(article) {
    const container = $('#featuredNews');
    if (!article) {
      container.innerHTML = '<div class="news-empty"><span><b>BERITA UTAMA SEGERA HADIR</b>Belum ada berita unggulan yang dipublikasikan.</span></div>';
      return;
    }
    container.innerHTML = `<a class="news-featured-image" href="${newsLink(article)}" aria-label="Baca ${escapeHtml(article.title)}">${imageMarkup(article.thumbnail, article.title)}</a>
      <div class="news-featured-content">
        <div class="news-featured-meta"><span class="news-category-badge">${escapeHtml(article.category)}</span><time class="news-date">${escapeHtml(formatDate(article.published_at))}</time></div>
        <h2>${escapeHtml(article.title)}</h2><p>${escapeHtml(article.excerpt || '')}</p>
        <a class="news-read-link" href="${newsLink(article)}">BACA SELENGKAPNYA <span>↗</span></a>
      </div>`;
  }
  function renderPopular(articles = []) {
    $('#popularNewsList').innerHTML = articles.length
      ? articles.map((article, index) => `<article class="news-popular-item">
          <span class="news-popular-rank">${String(index + 1).padStart(2, '0')}</span>
          <div><a href="${newsLink(article)}">${escapeHtml(article.title)}</a><small>${escapeHtml(article.category)} · ${Number(article.views) || 0} PEMBACA</small></div>
        </article>`).join('')
      : '<div class="news-empty"><span><b>BELUM ADA BERITA POPULER</b>Berita yang dipublikasikan akan tampil di sini.</span></div>';
  }
  function renderCategories(categories = []) {
    const all = [{ value: '', label: 'Semua Berita' }, ...categories.map(category => ({ value: category, label: category }))];
    $('#newsCategoryFilters').innerHTML = all.map(item => `<button class="news-category-filter${state.category === item.value ? ' active' : ''}" type="button" data-news-category="${escapeHtml(item.value)}" aria-pressed="${state.category === item.value}">${escapeHtml(item.label)}</button>`).join('');
  }
  function renderPagination() {
    const container = $('#newsPagination');
    if (state.totalPages <= 1) {
      container.innerHTML = '';
      return;
    }
    const pages = new Set([1, state.totalPages]);
    for (let page = Math.max(1, state.page - 1); page <= Math.min(state.totalPages, state.page + 1); page++) pages.add(page);
    const ordered = [...pages].sort((a, b) => a - b);
    const items = [];
    let previous = 0;
    for (const page of ordered) {
      if (previous && page - previous > 1) items.push('<span class="news-page-ellipsis" aria-hidden="true">…</span>');
      items.push(`<button class="news-page-button${page === state.page ? ' active' : ''}" type="button" data-news-page="${page}" aria-label="Halaman ${page}" aria-current="${page === state.page ? 'page' : 'false'}">${page}</button>`);
      previous = page;
    }
    container.innerHTML = `<button class="news-page-button" type="button" data-news-page="${state.page - 1}" aria-label="Halaman sebelumnya"${state.page === 1 ? ' disabled' : ''}>←</button>${items.join('')}<button class="news-page-button" type="button" data-news-page="${state.page + 1}" aria-label="Halaman selanjutnya"${state.page === state.totalPages ? ' disabled' : ''}>→</button>`;
  }
  async function loadNews() {
    const grid = $('#newsArticleGrid');
    grid.innerHTML = '<div class="news-loading">Memuat berita terbaru...</div>';
    const params = new URLSearchParams({ page: String(state.page), per_page: '9' });
    if (state.category) params.set('category', state.category);
    if (state.search) params.set('search', state.search);
    try {
      const response = await fetch(`/api/public/news?${params}`, { headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Gagal memuat berita (HTTP ${response.status}).`);
      renderCategories(data.categories || []);
      renderFeatured(data.featured);
      renderPopular(data.popular || []);
      grid.innerHTML = data.articles.length
        ? data.articles.map(articleCard).join('')
        : '<div class="news-empty"><span><b>BERITA BELUM TERSEDIA</b>Coba kata kunci atau kategori lain.</span></div>';
      state.totalPages = data.total_pages;
      renderPagination();
    } catch (error) {
      grid.innerHTML = `<div class="news-empty"><span><b>BERITA TIDAK DAPAT DIMUAT</b>${escapeHtml(error.message)}</span></div>`;
      $('#featuredNews').innerHTML = '';
      $('#popularNewsList').innerHTML = '';
      $('#newsPagination').innerHTML = '';
    }
  }
  function renderDetail(article) {
    document.title = `${article.title} — Berita IFL Event`;
    $('#articleCategory').textContent = article.category;
    $('#articleDate').textContent = formatDate(article.published_at);
    $('#articleDate').dateTime = article.published_at || '';
    $('#articleTitle').textContent = article.title;
    $('#articleExcerpt').textContent = article.excerpt || '';
    const author = String(article.author || 'Redaksi IFL Event').replace(/^by\s+/i, '').trim();
    $('#articleAuthor').textContent = author;
    $('#articleAuthorInitial').textContent = author.split(/\s+/).slice(0, 2)
      .map(name => name[0] || '').join('').toLocaleUpperCase('id-ID') || 'IFL';
    $('#articleViews').textContent = `${Number(article.views) || 0} PEMBACA`;
    const wordCount = String(article.content || '').trim().split(/\s+/).filter(Boolean).length;
    $('#articleReadingTime').textContent = `${Math.max(1, Math.ceil(wordCount / 200))} MENIT BACA`;
    if (article.thumbnail) {
      $('#articleThumbnail').src = imageUrl(article.thumbnail);
      $('#articleThumbnail').alt = article.title;
      $('#articleCoverWrap').hidden = false;
    } else {
      $('#articleCoverWrap').hidden = true;
    }
    const paragraphs = String(article.content || '').split(/\n+/).map(paragraph => paragraph.trim()).filter(Boolean);
    $('#articleContent').innerHTML = paragraphs.map(paragraph => `<p>${escapeHtml(paragraph)}</p>`).join('');
    const gallery = article.gallery || [];
    $('#articleGallerySection').hidden = !gallery.length;
    $('#articleGallery').innerHTML = gallery.map(image => `<a href="${imageUrl(image.image_name)}" target="_blank" rel="noopener noreferrer" aria-label="Buka foto galeri ${escapeHtml(article.title)}">${imageMarkup(image.image_name, `Galeri ${article.title}`)}</a>`).join('');
    const url = window.location.href;
    const shareText = `${article.title} — IFL Event`;
    $('#shareWhatsApp').href = `https://wa.me/?text=${encodeURIComponent(`${shareText}\n${url}`)}`;
    $('#shareFacebook').href = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
    $('#shareX').href = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(url)}`;
    $('#newsArticle').hidden = false;
    $('#newsDetailLoading').hidden = true;
  }
  async function loadDetail() {
    const slug = window.location.pathname.split('/').filter(Boolean).pop() || '';
    try {
      const response = await fetch(`/api/public/news/${encodeURIComponent(slug)}`, { headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Gagal memuat berita (HTTP ${response.status}).`);
      renderDetail(data.article);
      $('#relatedNews').innerHTML = data.related.length
        ? data.related.map(articleCard).join('')
        : '<div class="news-empty"><span><b>BELUM ADA BERITA TERKAIT</b>Lihat kembali berita terbaru IFL Event.</span></div>';
    } catch (error) {
      $('#newsDetailLoading').innerHTML = `<div class="news-empty"><span><b>BERITA TIDAK DITEMUKAN</b>${escapeHtml(error.message)}<br><a class="news-read-link" href="/berita">KEMBALI KE BERITA ↗</a></span></div>`;
      $('#relatedNews').innerHTML = '';
    }
  }
  const pageType = document.body.dataset.newsPage;
  if (pageType === 'list') {
    loadNews();
    $('#newsSearchForm').addEventListener('submit', event => {
      event.preventDefault();
      state.search = $('#newsSearch').value.trim();
      state.page = 1;
      loadNews();
    });
    $('#newsCategoryFilters').addEventListener('click', event => {
      const button = event.target.closest('[data-news-category]');
      if (!button) return;
      state.category = button.dataset.newsCategory;
      state.page = 1;
      loadNews();
    });
    $('#newsPagination').addEventListener('click', event => {
      const button = event.target.closest('[data-news-page]');
      if (!button || button.disabled) return;
      state.page = Number(button.dataset.newsPage);
      loadNews();
      window.scrollTo({ top: $('#newsArticleGrid').getBoundingClientRect().top + window.scrollY - 100, behavior: 'smooth' });
    });
  } else if (pageType === 'detail') {
    loadDetail();
    $('#shareCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        $('#shareMessage').textContent = 'Tautan berita berhasil disalin.';
      } catch {
        $('#shareMessage').textContent = 'Tidak dapat menyalin. Salin tautan dari bilah alamat browser.';
      }
    });
  }
  const menuToggle = $('#newsMenuToggle');
  menuToggle?.addEventListener('click', () => {
    const nav = $('#newsMainNav');
    const open = nav.classList.toggle('open');
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Tutup menu' : 'Buka menu');
  });
})();
