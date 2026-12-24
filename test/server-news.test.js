'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

test('public news, admin publishing, search, views, and secure image management work', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifl-news-test-'));
  const port = await unusedPort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-only-session-secret-with-more-than-32-characters',
      ADMIN_USERNAME: 'news-test',
      ADMIN_PASSWORD: 'news-test-password'
    },
    stdio: 'inherit'
  });
  let logs = '';
  child.on('error', error => { logs += `${error.message}\n`; });
  const baseUrl = `http://127.0.0.1:${port}`;
  let cookie = '';
  async function waitUntilReady() {
    const deadline = Date.now() + 10000;
    let lastStatus = 'no response';
    while (Date.now() < deadline) {
      if (child.exitCode !== null && child.exitCode !== undefined) throw new Error(`Test server exited unexpectedly:\n${logs}`);
      try {
        const response = await fetch(`${baseUrl}/api/session`);
        lastStatus = `HTTP ${response.status}`;
        if (response.ok) return;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Test server did not start (${lastStatus}):\n${logs}`);
  }
  async function request(url, options = {}) {
    const response = await fetch(`${baseUrl}${url}`, {
      ...options,
      headers: {
        ...(options.body && !Buffer.isBuffer(options.body) ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(options.method && options.method !== 'GET' ? { Origin: baseUrl } : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json();
    return { response, payload };
  }

  try {
    await waitUntilReady();
    const anonymousAdmin = await fetch(`${baseUrl}/api/admin/news`);
    assert.equal(anonymousAdmin.status, 401);
    const emptyNews = await request('/api/public/news');
    assert.equal(emptyNews.response.status, 200);
    assert.equal(emptyNews.payload.total, 0);

    const login = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ username: 'news-test', password: 'news-test-password' })
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get('set-cookie').split(';', 1)[0];

    const invalidCategory = await request('/api/admin/news', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Berita tidak valid',
        category: 'Tidak ada',
        author: 'Admin',
        content: 'Isi',
        status: 'published'
      })
    });
    assert.equal(invalidCategory.response.status, 400);

    const draftResult = await request('/api/admin/news', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Kabar IFL Pembukaan',
        category: 'Perlombaan',
        excerpt: 'Ringkasan berita pembukaan.',
        content: 'Paragraf pertama.\n\nParagraf kedua.',
        author: 'Admin IFL',
        status: 'draft',
        is_featured: false
      })
    });
    assert.equal(draftResult.response.status, 201);
    assert.equal(draftResult.payload.slug, 'kabar-ifl-pembukaan');
    const draftHidden = await request(`/api/public/news/${draftResult.payload.slug}`);
    assert.equal(draftHidden.response.status, 404);
    assert.equal((await request('/api/public/news')).payload.total, 0);

    const publish = await request(`/api/admin/news/${draftResult.payload.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: 'Kabar IFL Pembukaan',
        category: 'Perlombaan',
        excerpt: 'Ringkasan berita pembukaan.',
        content: 'Paragraf pertama.\n\nParagraf kedua dengan detail.',
        author: 'Redaksi IFL',
        status: 'published',
        is_featured: true
      })
    });
    assert.equal(publish.response.status, 200);

    const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS8AAAAASUVORK5CYII=', 'base64');
    const uploadedThumbnail = await request(`/api/admin/news/${draftResult.payload.id}/thumbnail`, {
      method: 'PUT',
      body: image,
      headers: { 'Content-Type': 'image/png' }
    });
    assert.equal(uploadedThumbnail.response.status, 200);
    const galleryImage = await request(`/api/admin/news/${draftResult.payload.id}/gallery`, {
      method: 'POST',
      body: image,
      headers: { 'Content-Type': 'image/png' }
    });
    assert.equal(galleryImage.response.status, 201);
    const invalidUpload = await request(`/api/admin/news/${draftResult.payload.id}/gallery`, {
      method: 'POST',
      body: Buffer.from('not an image'),
      headers: { 'Content-Type': 'image/png' }
    });
    assert.equal(invalidUpload.response.status, 400);
    const imageResponse = await fetch(`${baseUrl}/news-images/${uploadedThumbnail.payload.thumbnail}`);
    assert.equal(imageResponse.status, 200);

    const duplicateTitle = await request('/api/admin/news', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Kabar IFL Pembukaan',
        category: 'Jadwal Pertandingan',
        excerpt: '',
        content: 'Jadwal dan hasil pertandingan.',
        author: 'Admin IFL',
        status: 'published',
        is_featured: false
      })
    });
    assert.equal(duplicateTitle.payload.slug, 'kabar-ifl-pembukaan-2');

    const publicList = await request('/api/public/news?per_page=1&page=1');
    assert.equal(publicList.payload.total, 2);
    assert.equal(publicList.payload.total_pages, 2);
    assert.equal(publicList.payload.featured.slug, 'kabar-ifl-pembukaan');
    assert.equal(publicList.payload.popular[0].views, 0);
    const categoryList = await request('/api/public/news?category=Perlombaan');
    assert.equal(categoryList.payload.total, 1);
    const searchList = await request('/api/public/news?search=detail');
    assert.equal(searchList.payload.total, 1);
    const secondPage = await request('/api/public/news?per_page=1&page=2');
    assert.equal(secondPage.payload.articles.length, 1);

    const detailPage = await fetch(`${baseUrl}/berita/${draftResult.payload.slug}`);
    assert.equal(detailPage.status, 200);
    assert.match(await detailPage.text(), /Kabar IFL Pembukaan — Berita IFL Event/);
    const firstView = await request(`/api/public/news/${draftResult.payload.slug}`);
    assert.equal(firstView.payload.article.views, 1);
    assert.equal(firstView.payload.article.gallery.length, 1);
    assert.equal(firstView.payload.related.length, 1);
    const secondView = await request(`/api/public/news/${draftResult.payload.slug}`);
    assert.equal(secondView.payload.article.views, 2);

    const updatedFeatured = await request(`/api/admin/news/${duplicateTitle.payload.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: 'Kabar IFL Pembukaan',
        category: 'Jadwal Pertandingan',
        excerpt: 'Perubahan jadwal pertandingan.',
        content: 'Jadwal baru.',
        author: 'Admin IFL',
        status: 'published',
        is_featured: true
      })
    });
    assert.equal(updatedFeatured.response.status, 200);
    const adminNews = await request('/api/admin/news');
    assert.equal(adminNews.payload.articles.find(article => article.id === draftResult.payload.id).is_featured, 0);
    assert.equal(adminNews.payload.articles.find(article => article.id === draftResult.payload.id).content.includes('Paragraf kedua'), true);

    const deletedGallery = await request(`/api/admin/news/${draftResult.payload.id}/gallery/${galleryImage.payload.image.id}`, {
      method: 'DELETE'
    });
    assert.equal(deletedGallery.response.status, 200);
    const deletedArticle = await request(`/api/admin/news/${draftResult.payload.id}`, { method: 'DELETE' });
    assert.equal(deletedArticle.response.status, 200);
    assert.equal((await request(`/api/public/news/${draftResult.payload.slug}`)).response.status, 404);
    assert.equal((await fetch(`${baseUrl}/news-images/${uploadedThumbnail.payload.thumbnail}`)).status, 404);
    const sitemap = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(await sitemap.text(), /\/berita\/kabar-ifl-pembukaan-2/);
  } finally {
    child.kill('SIGTERM');
    await Promise.race([
      once(child, 'exit'),
      new Promise(resolve => setTimeout(resolve, 2000))
    ]);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
