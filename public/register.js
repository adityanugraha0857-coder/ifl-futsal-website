(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const token = location.pathname.split('/').filter(Boolean).at(-1) || '';
  let previewUrl = '';
  let pendingRegistrationId = null;
  let processedLogoFile = null;
  let logoProcessing = false;
  let logoProcessVersion = 0;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const capitalizeWords = value => String(value ?? '').toLocaleLowerCase('id-ID')
    .replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => separator + letter.toLocaleUpperCase('id-ID'));
  const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];

  const showError = message => {
    $('#registrationEventTitle').textContent = 'Link tidak tersedia';
    $('#registrationMessage').textContent = message;
    $('#registrationMessage').classList.add('error');
    $('#registrationForm').hidden = true;
  };
  const message = (text, error = false) => {
    $('#registrationMessage').textContent = text;
    $('#registrationMessage').classList.toggle('error', error);
  };
  function addPlayer() {
    const index = $('#registrationPlayers').children.length;
    if (index >= 30) return message('Maksimal 30 pemain.', true);
    const row = document.createElement('fieldset');
    row.className = 'registration-roster-entry';
    row.dataset.playerRow = '';
    row.innerHTML = `<legend>PEMAIN ${index + 1}</legend>
      <div class="registration-roster-fields">
        <div class="form-field"><label>NAMA PEMAIN *</label><input data-name required maxlength="100" placeholder="Nama lengkap"></div>
        <div class="form-field"><label>NOMOR PUNGGUNG *</label><input data-number required type="number" min="0" max="9999"></div>
        <div class="form-field"><label>TEMPAT, TANGGAL LAHIR *</label><input data-birth-info required maxlength="160" placeholder="Isi tempat dan tanggal lahir"><small class="password-hint">Contoh: Pontianak, 20 April 2009</small></div>
        <div class="form-field"><label>POSISI *</label><input data-position required maxlength="60" placeholder="Kiper, anchor, flank..."></div>
        <div class="form-field"><label>FOTO PEMAIN *</label><input data-photo required type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"></div>
      </div>
      <button class="mini-btn delete" data-remove type="button">Hapus pemain</button>`;
    $('#registrationPlayers').append(row);
  }
  function addStaff(role = 'Ofisial') {
    const index = $('#registrationStaff').children.length;
    if (index >= 10) return message('Maksimal 10 pelatih/ofisial.', true);
    const row = document.createElement('fieldset');
    row.className = 'registration-roster-entry';
    row.dataset.staffRow = '';
    row.innerHTML = `<legend>PELATIH / OFISIAL ${index + 1}</legend>
      <div class="registration-roster-fields">
        <div class="form-field"><label>NAMA *</label><input data-name required maxlength="100" placeholder="Nama lengkap"></div>
        <div class="form-field"><label>BAGIAN *</label><select data-role><option${role === 'Pelatih' ? ' selected' : ''}>Pelatih</option><option${role === 'Ofisial' ? ' selected' : ''}>Ofisial</option></select></div>
        <div class="form-field"><label>JABATAN *</label><input data-position required maxlength="60" placeholder="Pelatih kepala, manajer..."></div>
        <div class="form-field"><label>FOTO *</label><input data-photo required type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"></div>
      </div>
      <button class="mini-btn delete" data-remove type="button">Hapus</button>`;
    $('#registrationStaff').append(row);
  }
  async function loadEvent() {
    if (!/^[a-f0-9]{48}$/.test(token)) {
      showError('Link pendaftaran tidak valid.');
      return;
    }
    try {
      const response = await fetch(`/api/public/registrations/${encodeURIComponent(token)}`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Link pendaftaran tidak ditemukan.');
      $('#registrationEventTitle').textContent = data.event.title;
      $('#registrationEventMeta').textContent = [data.event.location, data.event.start_date].filter(Boolean).join(' · ');
      $('#registrationCategory').innerHTML = '<option value="">Pilih kategori</option>' +
        data.event.categories.map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
      if (!data.event.categories.length) {
        showError('Admin belum menambahkan kategori pertandingan untuk event ini.');
        return;
      }
      addPlayer();
      addStaff('Pelatih');
      addStaff('Ofisial');
      document.title = `Daftar Tim — ${data.event.title} | IFL Event`;
    } catch (error) {
      showError(error.message);
    }
  }
  function fileProblem(file, label) {
    if (!file) return `${label} wajib diunggah.`;
    if (file.size > 1024 * 1024) return `Ukuran ${label.toLowerCase()} maksimal 1 MB.`;
    if (!imageTypes.includes(file.type)) return `Gunakan foto PNG, JPG, atau WEBP untuk ${label.toLowerCase()}.`;
    return '';
  }
  async function removeUniformBackground(file) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas tidak tersedia.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();

    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const { data, width, height } = image;
    const corners = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]]
      .map(([cornerX, cornerY]) => {
        let red = 0, green = 0, blue = 0, count = 0;
        for (let y = Math.max(0, cornerY - 3); y <= Math.min(height - 1, cornerY + 3); y++) {
          for (let x = Math.max(0, cornerX - 3); x <= Math.min(width - 1, cornerX + 3); x++) {
            const offset = (y * width + x) * 4;
            if (data[offset + 3] < 32) continue;
            red += data[offset]; green += data[offset + 1]; blue += data[offset + 2]; count++;
          }
        }
        return count ? [red / count, green / count, blue / count] : null;
      });
    const opaqueCorners = corners.filter(Boolean);
    if (!opaqueCorners.length) return { file, removed: false, reason: 'transparent' };
    const distance = (first, second) => Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
    if (opaqueCorners.some(corner => distance(corner, opaqueCorners[0]) > 55)) {
      return { file, removed: false, reason: 'not-uniform' };
    }
    const background = opaqueCorners[0];
    const pixelCount = width * height;
    const visited = new Uint8Array(pixelCount);
    const queue = new Uint32Array(pixelCount);
    let head = 0;
    let tail = 0;
    let removed = 0;
    const threshold = 72;
    const enqueue = index => {
      if (visited[index]) return;
      visited[index] = 1;
      const offset = index * 4;
      if (data[offset + 3] < 8) {
        data[offset + 3] = 0;
        queue[tail++] = index;
        return;
      }
      const colorDistance = distance([data[offset], data[offset + 1], data[offset + 2]], background);
      if (colorDistance <= threshold) queue[tail++] = index;
    };
    for (let x = 0; x < width; x++) {
      enqueue(x);
      enqueue((height - 1) * width + x);
    }
    for (let y = 1; y < height - 1; y++) {
      enqueue(y * width);
      enqueue(y * width + width - 1);
    }
    while (head < tail) {
      const index = queue[head++];
      const offset = index * 4;
      const colorDistance = distance([data[offset], data[offset + 1], data[offset + 2]], background);
      data[offset + 3] = Math.round(data[offset + 3] * Math.max(0, Math.min(1, (colorDistance - 18) / (threshold - 18))));
      removed++;
      const x = index % width;
      const y = Math.floor(index / width);
      if (x > 0) enqueue(index - 1);
      if (x < width - 1) enqueue(index + 1);
      if (y > 0) enqueue(index - width);
      if (y < height - 1) enqueue(index + width);
    }
    if (!removed) return { file, removed: false, reason: 'not-detected' };
    context.putImageData(image, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob || blob.size > 1024 * 1024) return { file, removed: false, reason: 'output-too-large' };
    const filename = `${file.name.replace(/\.[^.]+$/, '')}-transparent.png`;
    return { file: new File([blob], filename, { type: 'image/png' }), removed: true };
  }
  function collectRoster() {
    const players = [...$('#registrationPlayers').querySelectorAll('[data-player-row]')].map(row => ({
      name: capitalizeWords(row.querySelector('[data-name]').value.trim()),
      number: row.querySelector('[data-number]').value,
      birthInfo: row.querySelector('[data-birth-info]').value.trim(),
      position: capitalizeWords(row.querySelector('[data-position]').value.trim()),
      photoFile: row.querySelector('[data-photo]').files[0]
    }));
    const staff = [...$('#registrationStaff').querySelectorAll('[data-staff-row]')].map(row => ({
      name: capitalizeWords(row.querySelector('[data-name]').value.trim()),
      role: row.querySelector('[data-role]').value,
      position: capitalizeWords(row.querySelector('[data-position]').value.trim()),
      photoFile: row.querySelector('[data-photo]').files[0]
    }));
    return { players, staff };
  }
  async function uploadPhoto(kind, index, file) {
    const response = await fetch(
      `/api/public/registrations/${encodeURIComponent(token)}/${pendingRegistrationId}/photos/${kind}/${index}`,
      { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }
    );
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Foto ${kind} ke-${index + 1} gagal diunggah.`);
    return result.photo_name;
  }
  $('#teamLogo').addEventListener('change', async () => {
    const requestVersion = ++logoProcessVersion;
    logoProcessing = false;
    $('#submitRegistration').disabled = false;
    const file = $('#teamLogo').files[0];
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = '';
    processedLogoFile = null;
    $('#logoPreview').hidden = !file;
    if (!file) return;
    const problem = fileProblem(file, 'Logo tim');
    if (problem) return message(problem, true);
    logoProcessing = true;
    $('#submitRegistration').disabled = true;
    message('Mendeteksi dan menghapus latar logo...');
    try {
      const result = await removeUniformBackground(file);
      if (requestVersion !== logoProcessVersion) return;
      processedLogoFile = result.file;
      previewUrl = URL.createObjectURL(result.file);
      $('#logoPreviewImage').src = previewUrl;
      $('#logoFileName').textContent = result.removed ? `${result.file.name} · latar dihapus` : file.name;
      if (result.removed) message('Logo siap diunggah dengan latar transparan.');
      else if (result.reason === 'transparent') message('Logo sudah transparan dan siap diunggah.');
      else message('Latar tidak terdeteksi sebagai warna polos; file asli tetap digunakan.', true);
    } catch (error) {
      if (requestVersion !== logoProcessVersion) return;
      processedLogoFile = file;
      previewUrl = URL.createObjectURL(file);
      $('#logoPreviewImage').src = previewUrl;
      $('#logoFileName').textContent = file.name;
      message('Penghapusan otomatis gagal; file asli tetap digunakan.', true);
    } finally {
      if (requestVersion === logoProcessVersion) {
        logoProcessing = false;
        $('#submitRegistration').disabled = false;
      }
    }
  });
  $('#registrationPlayers').addEventListener('click', event => {
    if (event.target.closest('[data-remove]')) event.target.closest('[data-player-row]').remove();
  });
  $('#registrationStaff').addEventListener('click', event => {
    if (event.target.closest('[data-remove]')) event.target.closest('[data-staff-row]').remove();
  });
  $('#addRegistrationPlayer').addEventListener('click', addPlayer);
  $('#addRegistrationStaff').addEventListener('click', () => addStaff());
  $('#registrationForm').addEventListener('input', event => {
    const input = event.target;
    if (!input.matches('#teamName, [data-name], [data-position], [data-birth-info]')) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    input.value = capitalizeWords(input.value);
    if (start !== null && end !== null) input.setSelectionRange(start, end);
  });

  $('#registrationForm').addEventListener('submit', async event => {
    event.preventDefault();
    $('#teamName').value = capitalizeWords($('#teamName').value.trim());
    const teamName = $('#teamName').value;
    if (logoProcessing) return message('Tunggu sampai proses logo selesai.', true);
    const logo = processedLogoFile || $('#teamLogo').files[0];
    const category = $('#registrationCategory').value;
    const { players, staff } = collectRoster();
    if (!teamName || !category) return message('Nama tim dan kategori wajib dipilih.', true);
    const logoError = fileProblem(logo, 'Logo tim');
    if (logoError) return message(logoError, true);
    if (!players.length || players.length > 30 || staff.length < 2 || staff.length > 10) {
      return message('Isi 1–30 pemain dan 2–10 pelatih/ofisial.', true);
    }
    const jerseys = players.map(player => Number(player.number));
    if (jerseys.some(number => !Number.isInteger(number) || number < 0 || number > 9999) ||
        new Set(jerseys).size !== jerseys.length) {
      return message('Nomor punggung wajib angka 0–9999 dan tidak boleh sama.', true);
    }
    if (!staff.some(member => member.role === 'Pelatih') || !staff.some(member => member.role === 'Ofisial')) {
      return message('Minimal satu pelatih dan satu ofisial wajib diisi.', true);
    }
    for (const [index, player] of players.entries()) {
      if (!player.name || !player.position || !player.birthInfo) {
        return message(`Nama, tempat/tanggal lahir, dan posisi pemain ke-${index + 1} wajib diisi.`, true);
      }
      const problem = fileProblem(player.photoFile, `Foto pemain ${index + 1}`);
      if (problem) return message(problem, true);
    }
    for (const [index, member] of staff.entries()) {
      if (!member.name || !member.position) return message(`Nama dan jabatan pelatih/ofisial ke-${index + 1} wajib diisi.`, true);
      const problem = fileProblem(member.photoFile, `Foto pelatih/ofisial ${index + 1}`);
      if (problem) return message(problem, true);
    }

    const button = $('#submitRegistration');
    button.disabled = true;
    message(pendingRegistrationId ? 'Melanjutkan pengiriman data roster...' : 'Mengirim pendaftaran...');
    try {
      if (!pendingRegistrationId) {
        const url = `/api/public/registrations/${encodeURIComponent(token)}?team_name=${encodeURIComponent(teamName)}&event_category=${encodeURIComponent(category)}&require_roster=1`;
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': logo.type },
          body: logo
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Pendaftaran gagal dikirim.');
        pendingRegistrationId = result.registration_id;
        $('#teamName').disabled = true;
        $('#registrationCategory').disabled = true;
        $('#teamLogo').disabled = true;
      }
      const preparedPlayers = [];
      for (const [index, player] of players.entries()) {
        preparedPlayers.push({
          name: player.name, number: Number(player.number), position: player.position,
          birth_info: player.birthInfo,
          photo: await uploadPhoto('player', index, player.photoFile)
        });
      }
      const preparedStaff = [];
      for (const [index, member] of staff.entries()) {
        preparedStaff.push({
          name: member.name, role: member.role, position: member.position,
          photo: await uploadPhoto('staff', index, member.photoFile)
        });
      }
      const rosterResponse = await fetch(
        `/api/public/registrations/${encodeURIComponent(token)}/${pendingRegistrationId}/roster`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_category: category,
            players: preparedPlayers.map(({ photo, ...player }) => player),
            staff: preparedStaff.map(({ photo, ...member }) => member)
          })
        }
      );
      const rosterResult = await rosterResponse.json();
      if (!rosterResponse.ok) throw new Error(rosterResult.error || 'Data roster gagal disimpan.');
      $('#registrationForm').hidden = true;
      $('#registrationSuccess').hidden = false;
      $('#registrationMessage').textContent = '';
    } catch (error) {
      message(`${error.message} Data pendaftaran tersimpan; tekan tombol lagi untuk melanjutkan.`, true);
      button.disabled = false;
    }
  });

  $('#year').textContent = new Date().getFullYear();
  loadEvent();
})();
