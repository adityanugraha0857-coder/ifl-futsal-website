'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const ExcelJS = require('exceljs');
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

test('team accounts manage a private roster and publish their team profile', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifl-team-account-test-'));
  const port = await unusedPort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-only-session-secret-with-more-than-32-characters',
      APP_BASE_URL: `http://127.0.0.1:${port}`
    },
    stdio: 'inherit'
  });
  const baseUrl = `http://127.0.0.1:${port}`;

  async function waitUntilReady() {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null && child.exitCode !== undefined) throw new Error('Test server exited unexpectedly.');
      try {
        const response = await fetch(`${baseUrl}/api/public/teams`);
        if (response.ok) return;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Test server did not start in time.');
  }

  async function request(url, options = {}, cookie = '') {
    const response = await fetch(`${baseUrl}${url}`, {
      ...options,
      headers: {
        ...(options.body && !(options.body instanceof Buffer) ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(options.method && options.method !== 'GET' ? { Origin: baseUrl } : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json();
    return { response, payload, cookie: response.headers.get('set-cookie')?.split(';', 1)[0] || cookie };
  }

  try {
    await waitUntilReady();
    const unauthorized = await request('/api/team/me');
    assert.equal(unauthorized.response.status, 401);
    assert.equal((await request('/api/admin/team-players')).response.status, 401);

    const testDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    testDb.prepare('INSERT INTO team_accounts(username,password_hash,team_name,email) VALUES(?,?,?,?)')
      .run('legacy-team', bcrypt.hashSync('legacy-team-password-123', 4), 'Tim Lama', 'legacy@example.test');
    testDb.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)')
      .run('test-admin', bcrypt.hashSync('test-admin-password-123', 4));
    testDb.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)')
      .run('other-admin', bcrypt.hashSync('other-admin-password-123', 4));
    testDb.close();
    const adminLogin = await request('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'test-admin', password: 'test-admin-password-123' })
    });
    assert.equal(adminLogin.response.status, 200);
    const unauthenticatedAdminUsernameChange = await request('/api/admin/change-username', {
      method: 'PUT',
      body: JSON.stringify({ current_password: 'test-admin-password-123', new_username: 'admin-updated' })
    });
    assert.equal(unauthenticatedAdminUsernameChange.response.status, 401);
    const wrongAdminUsernamePassword = await request('/api/admin/change-username', {
      method: 'PUT',
      body: JSON.stringify({ current_password: 'wrong-current-password', new_username: 'admin-updated' })
    }, adminLogin.cookie);
    assert.equal(wrongAdminUsernamePassword.response.status, 401);
    const invalidAdminUsername = await request('/api/admin/change-username', {
      method: 'PUT',
      body: JSON.stringify({ current_password: 'test-admin-password-123', new_username: 'ab' })
    }, adminLogin.cookie);
    assert.equal(invalidAdminUsername.response.status, 400);
    const duplicateAdminUsername = await request('/api/admin/change-username', {
      method: 'PUT',
      body: JSON.stringify({ current_password: 'test-admin-password-123', new_username: 'OTHER-ADMIN' })
    }, adminLogin.cookie);
    assert.equal(duplicateAdminUsername.response.status, 409);
    const changedAdminUsername = await request('/api/admin/change-username', {
      method: 'PUT',
      body: JSON.stringify({ current_password: 'test-admin-password-123', new_username: 'test-admin-updated' })
    }, adminLogin.cookie);
    assert.equal(changedAdminUsername.response.status, 200);
    assert.equal(changedAdminUsername.payload.username, 'test-admin-updated');
    assert.equal((await request('/api/session', {}, adminLogin.cookie)).payload.username, 'test-admin-updated');
    const updatedAdminDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    try {
      assert.equal(updatedAdminDb.prepare('SELECT username FROM admins WHERE username=?').get('test-admin-updated').username, 'test-admin-updated');
    } finally {
      updatedAdminDb.close();
    }
    const legacyLogin = await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'legacy-team', password: 'legacy-team-password-123' })
    });
    assert.equal(legacyLogin.response.status, 200);
    const disabledEmailLogin = await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'legacy@example.test', password: 'legacy-team-password-123' })
    });
    assert.equal(disabledEmailLogin.response.status, 401);
    const legacyProfile = await request('/api/team/me', {}, legacyLogin.cookie);
    assert.equal(Object.prototype.hasOwnProperty.call(legacyProfile.payload, 'email'), false);
    const disabledEmailChange = await request('/api/team/email', {
      method: 'PUT',
      body: JSON.stringify({ email: 'legacy.team@example.test' })
    }, legacyLogin.cookie);
    assert.equal(disabledEmailChange.response.status, 410);
    const registration = await request('/api/team/register', {
      method: 'POST',
      body: JSON.stringify({ team_name: 'Tim Satu', username: 'tim.satu', password: 'team-one-password-123' })
    });
    assert.equal(registration.response.status, 403);
    const unauthenticatedCreate = await request('/api/admin/teams', {
      method: 'POST',
      body: JSON.stringify({
        team_name: 'Tim Satu', team_type: 'Club', username: 'tim.satu',
        password: 'team-one-password-123'
      })
    });
    assert.equal(unauthenticatedCreate.response.status, 401);
    const createdAccount = await request('/api/admin/teams', {
      method: 'POST',
      body: JSON.stringify({
        team_name: 'Tim Satu', team_type: 'Club', username: 'tim.satu',
        password: 'team-one-password-123'
      })
    }, adminLogin.cookie);
    assert.equal(createdAccount.response.status, 201);
    assert.equal(createdAccount.payload.team.team_name, 'Tim Satu');
    assert.equal(createdAccount.payload.team.team_type, 'Club');
    const accountList = await request('/api/admin/teams', {}, adminLogin.cookie);
    const managedAccount = accountList.payload.teams.find(team => team.id === createdAccount.payload.team.id);
    assert.equal(managedAccount.username, 'tim.satu');
    assert.equal(Object.prototype.hasOwnProperty.call(managedAccount, 'email'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(managedAccount, 'password'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(managedAccount, 'password_hash'), false);
    const accountLogin = await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'tim.satu', password: 'team-one-password-123' })
    });
    assert.equal(accountLogin.response.status, 200);
    const firstCookie = accountLogin.cookie;
    const changeUsername = await request('/api/team/username', {
      method: 'PUT',
      body: JSON.stringify({ username: 'tim-satu', current_password: 'team-one-password-123' })
    }, firstCookie);
    assert.equal(changeUsername.response.status, 200);
    assert.equal(changeUsername.payload.username, 'tim-satu');
    assert.equal((await request('/api/team/me', {}, firstCookie)).payload.username, 'tim-satu');

    const numericProfileName = await request('/api/team/profile', {
      method: 'PUT',
      body: JSON.stringify({ team_name: 'Tim 7 & FC' })
    }, firstCookie);
    assert.equal(numericProfileName.response.status, 200);
    assert.equal(numericProfileName.payload.team_name, 'Tim 7 & Fc');
    const profileUpdate = await request('/api/team/profile', {
      method: 'PUT',
      body: JSON.stringify({ team_name: 'Tim Satu', team_type: 'Student' })
    }, firstCookie);
    assert.equal(profileUpdate.response.status, 200);
    assert.equal(profileUpdate.payload.team_type, 'Student');

    const duplicateAdminAccount = await request('/api/admin/teams', {
      method: 'POST',
      body: JSON.stringify({
        team_name: 'TIM SATU', team_type: 'Club', username: 'tim.dua',
        password: 'team-two-password-123'
      })
    }, adminLogin.cookie);
    assert.equal(duplicateAdminAccount.response.status, 409);
    const resetAccount = await request('/api/admin/teams', {
      method: 'POST',
      body: JSON.stringify({
        team_name: 'Tim Admin', team_type: 'Student', username: 'admin-reset',
        password: 'account-temp-password-123'
      })
    }, adminLogin.cookie);
    assert.equal(resetAccount.response.status, 201);
    const resetAccountLogin = await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin-reset', password: 'account-temp-password-123' })
    });
    assert.equal(resetAccountLogin.response.status, 200);
    const adminUsernameUpdate = await request(`/api/admin/teams/${resetAccount.payload.team.id}/username`, {
      method: 'PUT',
      body: JSON.stringify({ username: 'admin-managed' })
    }, adminLogin.cookie);
    assert.equal(adminUsernameUpdate.response.status, 200);
    const shortAdminPasswordReset = await request(`/api/admin/teams/${resetAccount.payload.team.id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ password: '1234567' })
    }, adminLogin.cookie);
    assert.equal(shortAdminPasswordReset.response.status, 400);
    const adminPasswordReset = await request(`/api/admin/teams/${resetAccount.payload.team.id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ password: '12345678' })
    }, adminLogin.cookie);
    assert.equal(adminPasswordReset.response.status, 200);
    assert.equal(Object.prototype.hasOwnProperty.call(adminPasswordReset.payload, 'password'), false);
    assert.equal((await request('/api/team/me', {}, resetAccountLogin.cookie)).response.status, 401);
    assert.equal((await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin-managed', password: '12345678' })
    })).response.status, 200);

    const addPlayer = await request('/api/team/players', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Pemain Satu', number: 10, position: 'Flank',
        birth_place: 'Pontianak', birth_date: '2005-04-15', nik: '1234567890123456'
      })
    }, firstCookie);
    assert.equal(addPlayer.response.status, 201);
    const playerId = addPlayer.payload.id;
    assert.equal(addPlayer.payload.verified, 0);
    const playerPassCards = await request('/api/team/pass-cards', {}, firstCookie);
    assert.equal(playerPassCards.response.status, 200);
    const newPlayerCard = playerPassCards.payload.cards.find(card => card.member_name === 'Pemain Satu');
    assert.ok(newPlayerCard, 'adding a team player should create an ID Card immediately');
    assert.equal(newPlayerCard.card_enabled, false, 'unapproved player cards remain private');
    const playerPassToken = await request('/api/team/pass-cards/batch', {
      method: 'POST',
      body: JSON.stringify({ member_ids: [newPlayerCard.id] })
    }, firstCookie);
    assert.equal(playerPassToken.response.status, 200);
    const newPlayerToken = playerPassToken.payload.tokens[0];
    assert.equal((await request(`/api/pass/card/${newPlayerToken}`, {}, '')).response.status, 404);
    assert.equal((await request(`/api/pass/card/${newPlayerToken}`, {}, firstCookie)).response.status, 200);
    const publicPassDirectory = await request('/api/pass/directory');
    assert.equal(publicPassDirectory.response.status, 200);
    assert.equal(publicPassDirectory.payload.teams.some(team =>
      team.members.some(member => member.member_name === 'Pemain Satu')
    ), false, 'unapproved team cards should not appear publicly');
    const invalidNik = await request('/api/team/players', {
      method: 'POST',
      body: JSON.stringify({
        name: 'NIK Salah', number: 11, position: 'Anchor',
        birth_place: 'Pontianak', birth_date: '2005-04-15', nik: '1234'
      })
    }, firstCookie);
    assert.equal(invalidNik.response.status, 400);
    const duplicateNumber = await request('/api/team/players', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Pemain Dua', number: 10, position: 'Anchor',
        birth_place: 'Pontianak', birth_date: '2005-04-15', nik: '2234567890123456'
      })
    }, firstCookie);
    assert.equal(duplicateNumber.response.status, 201);
    const playerPhotoBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const playerPhoto = await request(`/api/team/players/${playerId}/photo`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: playerPhotoBytes
    }, firstCookie);
    assert.equal(playerPhoto.response.status, 200);
    const today = new Date();
    const birthDateForAge16 = new Date(today.getFullYear() - 16, today.getMonth(), today.getDate());
    const birthDateForAge15 = new Date(today.getFullYear() - 16, today.getMonth(), today.getDate() + 1);
    const dateOnly = date => [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-');
    const updatePlayer = await request(`/api/team/players/${playerId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Pemain Diperbarui', number: 12, position: 'Kiper',
        birth_place: 'Singkawang', birth_date: dateOnly(birthDateForAge16), nik: '1234567890123456'
      })
    }, firstCookie);
    assert.equal(updatePlayer.response.status, 200);
    assert.equal(updatePlayer.payload.name, 'Pemain Diperbarui');
    assert.equal(updatePlayer.payload.number, 12);
    assert.equal(updatePlayer.payload.photo_name, playerPhoto.payload.photo_name);
    assert.equal(updatePlayer.payload.verified, 0);
    const updatedPlayerCard = await request(`/api/pass/card/${newPlayerToken}`, {}, firstCookie);
    assert.equal(updatedPlayerCard.payload.member.member_name, 'Pemain Diperbarui');
    assert.equal(updatedPlayerCard.payload.member.jersey_number, 12);
    assert.ok(updatedPlayerCard.payload.member.photo_url);
    const invalidPlayerEdit = await request(`/api/team/players/${playerId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Pemain Salah', number: 12, position: 'Anchor',
        birth_place: 'Pontianak', birth_date: '2005-04-15', nik: '123'
      })
    }, firstCookie);
    assert.equal(invalidPlayerEdit.response.status, 400);
    const ownPlayerPhoto = await fetch(`${baseUrl}/api/team/players/${playerId}/photo`, {
      headers: { Cookie: firstCookie }
    });
    assert.equal(ownPlayerPhoto.status, 200);
    let incompletePlayerId;
    for (let index = 0; index < 298; index++) {
      const rosterPlayer = await request('/api/team/players', {
        method: 'POST',
        body: JSON.stringify({
          name: `Pemain ${index + 2}`, number: 100 + index, position: 'Flank',
          birth_place: 'Pontianak',
          birth_date: index === 0 ? dateOnly(birthDateForAge15) : '2005-04-15',
          nik: `${String(index + 2).padStart(16, '0')}`
        })
      }, firstCookie);
      assert.equal(rosterPlayer.response.status, 201);
      if (index === 0) incompletePlayerId = rosterPlayer.payload.id;
    }
    const overRosterLimit = await request('/api/team/players', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Pemain Tiga Ratus Satu', number: 999, position: 'Anchor',
        birth_place: 'Pontianak', birth_date: '2005-04-15', nik: '9999999999999999'
      })
    }, firstCookie);
    assert.equal(overRosterLimit.response.status, 409);
    const duplicateNumberEdit = await request(`/api/team/players/${playerId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Pemain Diperbarui', number: 100, position: 'Kiper',
        birth_place: 'Singkawang', birth_date: dateOnly(birthDateForAge16), nik: '1234567890123456'
      })
    }, firstCookie);
    assert.equal(duplicateNumberEdit.response.status, 200);

    const addStaff = await request('/api/team/staff', {
      method: 'POST',
      body: JSON.stringify({ name: 'Pelatih Satu', role: 'Pelatih', position: 'Pelatih Kepala' })
    }, firstCookie);
    assert.equal(addStaff.response.status, 201);
    assert.deepEqual(addStaff.payload.participant_account,{
      username:'pelatih.satu',password:'12345678'
    });
    const staffId = addStaff.payload.id;
    const staffPassCards = await request('/api/team/pass-cards', {}, firstCookie);
    assert.equal(staffPassCards.response.status, 200);
    const newCoachCard = staffPassCards.payload.cards.find(card =>
      card.member_type === 'coach' && card.member_name === 'Pelatih Satu'
    );
    assert.ok(newCoachCard, 'adding team staff should create an ID Card immediately');
    const addOfficial = await request('/api/team/staff', {
      method: 'POST',
      body: JSON.stringify({ name: 'Ofisial Satu', role: 'Ofisial', position: 'Manajer Tim' })
    }, firstCookie);
    assert.equal(addOfficial.response.status, 201);
    assert.deepEqual(addOfficial.payload.participant_account,{
      username:'ofisial.satu',password:'12345678'
    });
    const unchangedOfficial = await request(`/api/team/staff/${addOfficial.payload.id}`, {
      method: 'PUT',
      body: JSON.stringify({ name: 'Ofisial Satu', role: 'Ofisial', position: 'Manajer Tim' })
    }, firstCookie);
    assert.equal(unchangedOfficial.response.status, 200);
    const updateStaff = await request(`/api/team/staff/${staffId}`, {
      method: 'PUT',
      body: JSON.stringify({ name: 'Pelatih Diperbarui', role: 'Pelatih', position: 'Pelatih Utama' })
    }, firstCookie);
    assert.equal(updateStaff.response.status, 200);
    assert.equal(updateStaff.payload.name, 'Pelatih Diperbarui');
    const updatedCoachToken = await request('/api/team/pass-cards/batch', {
      method: 'POST',
      body: JSON.stringify({ member_ids: [newCoachCard.id] })
    }, firstCookie);
    assert.equal(updatedCoachToken.response.status, 200);
    const updatedCoachCard = await request(`/api/pass/card/${updatedCoachToken.payload.tokens[0]}`, {}, firstCookie);
    assert.equal(updatedCoachCard.payload.member.member_name, 'Pelatih Diperbarui');
    assert.equal(updatedCoachCard.payload.member.position, 'Pelatih Utama');
    const invalidStaffEdit = await request(`/api/team/staff/${staffId}`, {
      method: 'PUT',
      body: JSON.stringify({ name: 'Staf Salah', role: 'Manajer', position: 'Manajer' })
    }, firstCookie);
    assert.equal(invalidStaffEdit.response.status, 400);

    const logoBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const logo = await request('/api/team/logo', {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: logoBytes
    }, firstCookie);
    assert.equal(logo.response.status, 200);

    const secondAccount = await request('/api/admin/teams', {
      method: 'POST',
      body: JSON.stringify({
        team_name: 'Tim Dua', team_type: 'Student', username: 'tim.dua',
        password: 'team-two-password-123'
      })
    }, adminLogin.cookie);
    assert.equal(secondAccount.response.status, 201);
    const secondRegistration = await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'tim.dua', password: 'team-two-password-123' })
    });
    assert.equal(secondRegistration.response.status, 200);
    const crossTeamDelete = await request(`/api/team/players/${playerId}`, { method: 'DELETE' }, secondRegistration.cookie);
    assert.equal(crossTeamDelete.response.status, 404);
    const crossTeamPlayerEdit = await request(`/api/team/players/${playerId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Pemain Diubah Tim Lain', number: 12, position: 'Anchor',
        birth_place: 'Pontianak', birth_date: '2005-04-15', nik: '1234567890123456'
      })
    }, secondRegistration.cookie);
    assert.equal(crossTeamPlayerEdit.response.status, 404);
    const crossTeamStaffEdit = await request(`/api/team/staff/${staffId}`, {
      method: 'PUT',
      body: JSON.stringify({ name: 'Staf Diubah Tim Lain', role: 'Pelatih', position: 'Pelatih' })
    }, secondRegistration.cookie);
    assert.equal(crossTeamStaffEdit.response.status, 404);
    const crossTeamPhoto = await fetch(`${baseUrl}/api/team/players/${playerId}/photo`, {
      headers: { Cookie: secondRegistration.cookie }
    });
    assert.equal(crossTeamPhoto.status, 404);
    const disabledEmailChangeForAccount = await request('/api/team/email', {
      method: 'PUT',
      body: JSON.stringify({ email: 'tim.satu@example.test' })
    }, secondRegistration.cookie);
    assert.equal(disabledEmailChangeForAccount.response.status, 410);

    const activityDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    const activityEventId = Number(activityDb.prepare('INSERT INTO events(title,start_date) VALUES(?,?)')
      .run('Turnamen Uji', '2026-01-01').lastInsertRowid);
    activityDb.prepare('INSERT INTO event_teams(event_id,team_name,logo_name) VALUES(?,?,?)')
      .run(activityEventId, ' TIM   SATU ', 'tim-satu.png');
    activityDb.close();

    const publicTeams = await request('/api/public/teams');
    assert.equal(publicTeams.payload.length, 4);
    const firstTeam = publicTeams.payload.find(team => team.team_name === 'Tim Satu');
    assert.ok(firstTeam.logo_name);
    assert.equal(firstTeam.team_type, 'Student');
    assert.equal(firstTeam.players.length, 300);
    const publicPendingPlayer = firstTeam.players.find(player => player.id === playerId);
    assert.equal(publicPendingPlayer.name, 'Pemain Diperbarui');
    assert.equal(publicPendingPlayer.verified, 0);
    assert.equal(publicPendingPlayer.age, 16);
    assert.equal(publicPendingPlayer.birth_place, 'Singkawang');
    assert.equal(publicPendingPlayer.birth_date, dateOnly(birthDateForAge16));
    assert.equal(Object.prototype.hasOwnProperty.call(publicPendingPlayer, 'nik'), false);
    const playerWithUpcomingBirthday = firstTeam.players.find(player => player.id === incompletePlayerId);
    assert.equal(playerWithUpcomingBirthday.age, 15);
    assert.ok(firstTeam.staff.some(member => member.role === 'Pelatih' && member.name === 'Pelatih Diperbarui'));
    assert.equal(firstTeam.event_count, 1);
    const teamPrivateProfile = await request('/api/team/me', {}, firstCookie);
    assert.equal(teamPrivateProfile.payload.players.length, 300);
    assert.equal(teamPrivateProfile.payload.players.find(player => player.id === playerId).nik, '1234567890123456');
    assert.equal(teamPrivateProfile.payload.event_count, 1);
    assert.equal(teamPrivateProfile.payload.players.find(player => player.id === playerId).age, 16);
    const registeredBirthYear = Number(dateOnly(birthDateForAge16).slice(0, 4));
    const secondEligiblePlayer = teamPrivateProfile.payload.players.find(player =>
      player.id !== playerId && Number(player.birth_date?.slice(0, 4)) >= registeredBirthYear
    );
    assert.ok(secondEligiblePlayer);
    const removeLegacyActivityTeam = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    removeLegacyActivityTeam.prepare('DELETE FROM event_teams WHERE event_id=?').run(activityEventId);
    removeLegacyActivityTeam.close();

    const defaultPlayerLimit = await request('/api/admin/data', {}, adminLogin.cookie);
    assert.equal(defaultPlayerLimit.payload.events.find(event => event.id === activityEventId).max_players_per_team, 30);
    const unauthorizedPlayerExport = await request(`/api/admin/events/${activityEventId}/player-names/export`);
    assert.equal(unauthorizedPlayerExport.response.status, 401);
    const openEventUpdate = await request(`/api/admin/events/${activityEventId}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: 'Turnamen Uji',
        category: 'Turnamen',
        location: 'Pontianak',
        status: 'Pendaftaran Dibuka',
        start_date: '2026-01-01',
        categories: ['U-16'],
        category_birth_year_minimums: { 'U-16': registeredBirthYear },
        max_players_per_team: 1
      })
    }, adminLogin.cookie);
    assert.equal(openEventUpdate.response.status, 200);
    const invalidPlayerLimit = await request(`/api/admin/events/${activityEventId}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: 'Turnamen Uji',
        category: 'Turnamen',
        location: 'Pontianak',
        status: 'Pendaftaran Dibuka',
        start_date: '2026-01-01',
        categories: ['U-16'],
        max_players_per_team: 31
      })
    }, adminLogin.cookie);
    assert.equal(invalidPlayerLimit.response.status, 400);
    assert.equal((await request('/api/team/open-events')).response.status, 401);
    const openEvents = await request('/api/team/open-events', {}, firstCookie);
    assert.equal(openEvents.response.status, 200);
    assert.equal(openEvents.payload[0].category_birth_year_minimums['U-16'], registeredBirthYear);
    assert.equal(openEvents.payload[0].max_players_per_team, 1);
    const registrationPayload = {
      event_id: activityEventId,
      event_category: 'U-16',
      player_ids: [playerId],
      staff_ids: [staffId, addOfficial.payload.id]
    };
    const unverifiedRegistration = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify(registrationPayload)
    }, firstCookie);
    assert.equal(unverifiedRegistration.response.status, 202);
    const rejectUnverifiedRegistration = await request(
      `/api/admin/participant-registrations/${unverifiedRegistration.payload.registration_id}`,
      { method: 'PUT', body: JSON.stringify({ status: 'rejected' }) },
      adminLogin.cookie
    );
    assert.equal(rejectUnverifiedRegistration.response.status, 200);
    const verifyBeforeRegistration = await request(`/api/admin/team-players/${playerId}/verification`, {
      method: 'PUT',
      body: JSON.stringify({ verified: true })
    }, adminLogin.cookie);
    assert.equal(verifyBeforeRegistration.response.status, 200);
    const unauthorizedRegistration = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify(registrationPayload)
    });
    assert.equal(unauthorizedRegistration.response.status, 401);
    const tightenBirthYearRule = await request(`/api/admin/events/${activityEventId}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: 'Turnamen Uji',
        category: 'Turnamen',
        location: 'Pontianak',
        status: 'Pendaftaran Dibuka',
        start_date: '2026-01-01',
        categories: ['U-16'],
        category_birth_year_minimums: { 'U-16': registeredBirthYear + 1 },
        max_players_per_team: 1
      })
    }, adminLogin.cookie);
    assert.equal(tightenBirthYearRule.response.status, 200);
    const ineligibleRegistration = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify(registrationPayload)
    }, firstCookie);
    assert.equal(ineligibleRegistration.response.status, 409);
    assert.match(ineligibleRegistration.payload.error, /batas tahun lahir minimal/);
    const updateEligibleBirthYear = await request(`/api/admin/events/${activityEventId}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: 'Turnamen Uji',
        category: 'Turnamen',
        location: 'Pontianak',
        status: 'Pendaftaran Dibuka',
        start_date: '2026-01-01',
        categories: ['U-16'],
        category_birth_year_minimums: { 'U-16': registeredBirthYear },
        max_players_per_team: 1
      })
    }, adminLogin.cookie);
    assert.equal(updateEligibleBirthYear.response.status, 200);
    const overLimitRegistration = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify({ ...registrationPayload, player_ids: [playerId, secondEligiblePlayer.id] })
    }, firstCookie);
    assert.equal(overLimitRegistration.response.status, 400);
    assert.match(overLimitRegistration.payload.error, /1–1 pemain/);
    const successfulRegistration = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify(registrationPayload)
    }, firstCookie);
    assert.equal(successfulRegistration.response.status, 202);
    assert.equal(successfulRegistration.payload.event_category, 'U-16');
    assert.equal(successfulRegistration.payload.status, 'pending');
    const pendingEvent = await request(`/api/public/events/${activityEventId}`);
    assert.equal(pendingEvent.response.status, 200);
    assert.equal(pendingEvent.payload.participants.length, 0);
    const pendingAdminData = await request('/api/admin/data', {}, adminLogin.cookie);
    const pendingTeamRegistration = pendingAdminData.payload.participant_registrations
      .find(registration => registration.id === successfulRegistration.payload.registration_id);
    assert.equal(pendingTeamRegistration.status, 'pending');
    assert.equal(pendingTeamRegistration.team_account_id, teamPrivateProfile.payload.id);
    assert.equal(pendingTeamRegistration.roster.players[0].name, 'Pemain Diperbarui');
    const approveRegistration = await request(
      `/api/admin/participant-registrations/${successfulRegistration.payload.registration_id}`,
      { method: 'PUT', body: JSON.stringify({ status: 'approved' }) },
      adminLogin.cookie
    );
    assert.equal(approveRegistration.response.status, 200);
    const approvedPassCards = await request('/api/team/pass-cards', {}, firstCookie);
    assert.equal(approvedPassCards.response.status, 200);
    const approvedPlayerPass = approvedPassCards.payload.cards.find(card => card.member_name === 'Pemain Diperbarui');
    const approvedCoachPass = approvedPassCards.payload.cards.find(card => card.member_name === 'Pelatih Diperbarui');
    assert.ok(approvedPlayerPass, JSON.stringify(approvedPassCards.payload.cards));
    assert.ok(approvedCoachPass, JSON.stringify(approvedPassCards.payload.cards));
    assert.equal(approvedPlayerPass.card_enabled, true);
    assert.equal(approvedCoachPass.card_enabled, true);
    const registeredEvent = await request(`/api/public/events/${activityEventId}`);
    assert.equal(registeredEvent.response.status, 200);
    assert.equal(registeredEvent.payload.participants.length, 1);
    assert.equal(registeredEvent.payload.participants[0].name, 'Tim Satu');
    assert.equal(registeredEvent.payload.participants[0].players[0].name, 'Pemain Diperbarui');
    assert.equal(Object.prototype.hasOwnProperty.call(registeredEvent.payload.participants[0].players[0], 'nik'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(registeredEvent.payload.participants[0].players[0], 'team_account_player_id'), false);
    assert.equal(registeredEvent.payload.participants[0].staff.length, 2);
    const playerNamesExport = await fetch(`${baseUrl}/api/admin/events/${activityEventId}/player-names/export`, {
      headers: { Cookie: adminLogin.cookie }
    });
    assert.equal(playerNamesExport.status, 200);
    assert.match(playerNamesExport.headers.get('content-type'), /spreadsheetml\.sheet/);
    const playerNamesWorkbook = new ExcelJS.Workbook();
    await playerNamesWorkbook.xlsx.load(Buffer.from(await playerNamesExport.arrayBuffer()));
    const categorySheet = playerNamesWorkbook.getWorksheet('U-16');
    assert.equal(categorySheet.getCell('A1').value, 'Turnamen Uji');
    assert.equal(categorySheet.getCell('A2').value, 'U-16');
    assert.equal(categorySheet.getCell('A3').value, 'Tim Satu');
    assert.equal(categorySheet.getCell('A4').value, 'Pemain Diperbarui (GK)');
    assert.equal(categorySheet.getCell('B4').value, null);
    const repeatRegistration = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify(registrationPayload)
    }, firstCookie);
    assert.equal(repeatRegistration.response.status, 409);
    const crossTeamDuplicatePlayer = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify({
        ...registrationPayload,
        team_name: 'Tim Dua',
        player_ids: [playerId]
      })
    }, firstCookie);
    assert.equal(crossTeamDuplicatePlayer.response.status, 409);
    assert.match(crossTeamDuplicatePlayer.payload.error, /sudah masuk lineup tim lain/);
    const secondPlayerPhoto = await request(`/api/team/players/${secondEligiblePlayer.id}/photo`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    }, firstCookie);
    assert.equal(secondPlayerPhoto.response.status, 200);
    const verifySecondEligiblePlayer = await request(`/api/admin/team-players/${secondEligiblePlayer.id}/verification`, {
      method: 'PUT',
      body: JSON.stringify({ verified: true })
    }, adminLogin.cookie);
    assert.equal(verifySecondEligiblePlayer.response.status, 200);
    const secondTeamRegistration = await request('/api/team/event-registrations', {
      method: 'POST',
      body: JSON.stringify({
        ...registrationPayload,
        team_name: 'Tim Dua',
        player_ids: [secondEligiblePlayer.id]
      })
    }, firstCookie);
    assert.equal(secondTeamRegistration.response.status, 202);
    assert.equal(secondTeamRegistration.payload.team_name, 'Tim Dua');
    const openEventsAfterRegistration = await request('/api/team/open-events', {}, firstCookie);
    assert.equal(openEventsAfterRegistration.payload[0].already_registered, false);
    assert.equal(openEventsAfterRegistration.payload[0].registration_status, null);
    const disabledLinkCreation = await request(`/api/admin/events/${activityEventId}/registration-link`, {
      method: 'PUT'
    }, adminLogin.cookie);
    assert.equal(disabledLinkCreation.response.status, 410);
    const disabledPublicRegistration = await request(`/api/public/registrations/${'a'.repeat(48)}`);
    assert.equal(disabledPublicRegistration.response.status, 410);
    assert.equal((await fetch(`${baseUrl}/daftar/${'a'.repeat(48)}`)).status, 404);
    assert.equal((await fetch(`${baseUrl}/register.html`)).status, 410);
    const adminReview = await request('/api/admin/team-players', {}, adminLogin.cookie);
    assert.equal(adminReview.response.status, 200);
    const pendingPlayer = adminReview.payload.find(player => player.id === playerId);
    assert.equal(pendingPlayer.nik, '1234567890123456');
    assert.equal(pendingPlayer.name, 'Pemain Diperbarui');
    assert.equal(pendingPlayer.verified, 1);
    const adminPlayerPhoto = await fetch(`${baseUrl}/api/admin/team-players/${playerId}/photo`, {
      headers: { Cookie: adminLogin.cookie }
    });
    assert.equal(adminPlayerPhoto.status, 200);
    const incompleteVerification = await request(`/api/admin/team-players/${incompletePlayerId}/verification`, {
      method: 'PUT',
      body: JSON.stringify({ verified: true })
    }, adminLogin.cookie);
    assert.equal(incompleteVerification.response.status, 200);
    const resetVerifiedPlayer = await request(`/api/admin/team-players/${playerId}/verification`, {
      method: 'PUT',
      body: JSON.stringify({ verified: false })
    }, adminLogin.cookie);
    assert.equal(resetVerifiedPlayer.response.status, 200);
    const verifiedPlayer = await request(`/api/admin/team-players/${playerId}/verification`, {
      method: 'PUT',
      body: JSON.stringify({ verified: true })
    }, adminLogin.cookie);
    assert.equal(verifiedPlayer.response.status, 200);
    const publicAfterVerification = await request('/api/public/teams');
    const publicTeam = publicAfterVerification.payload.find(team => team.team_name === 'Tim Satu');
    assert.equal(publicTeam.players.length, 300);
    const publishedPlayer = publicTeam.players.find(player => player.id === playerId);
    assert.equal(publishedPlayer.name, 'Pemain Diperbarui');
    assert.equal(publishedPlayer.verified, 1);
    assert.ok(publishedPlayer.photo_name);
    assert.equal(publishedPlayer.birth_place, 'Singkawang');
    assert.equal(publishedPlayer.birth_date, dateOnly(birthDateForAge16));
    assert.equal(Object.prototype.hasOwnProperty.call(publishedPlayer, 'nik'), false);
    const editVerifiedPlayer = await request(`/api/team/players/${playerId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Nama Tidak Boleh Berubah', number: 12, position: 'Anchor',
        birth_place: 'Pontianak', birth_date: dateOnly(birthDateForAge16), nik: '1234567890123456'
      })
    }, firstCookie);
    assert.equal(editVerifiedPlayer.response.status, 409);
    const editVerifiedNumber = await request(`/api/team/players/${playerId}`, {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Pemain Diperbarui', number: 12, position: 'Kiper',
        birth_place: 'Singkawang', birth_date: dateOnly(birthDateForAge16), nik: '1234567890123456'
      })
    }, firstCookie);
    assert.equal(editVerifiedNumber.response.status, 200, editVerifiedNumber.payload.error);
    assert.equal(editVerifiedNumber.payload.number, 12);
    assert.equal(editVerifiedNumber.payload.name, 'Pemain Diperbarui');
    const replaceVerifiedPlayerPhoto = await request(`/api/team/players/${playerId}/photo`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: playerPhotoBytes
    }, firstCookie);
    assert.equal(replaceVerifiedPlayerPhoto.response.status, 409);
    const profileAfterRejectedEdit = await request('/api/team/me', {}, firstCookie);
    const verifiedProfilePlayer = profileAfterRejectedEdit.payload.players.find(player => player.id === playerId);
    assert.equal(verifiedProfilePlayer.name, 'Pemain Diperbarui');
    assert.equal(verifiedProfilePlayer.verified, 1);
    assert.equal(verifiedProfilePlayer.number, 12);

    const login = await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'tim-satu', password: 'team-one-password-123' })
    });
    assert.equal(login.response.status, 200);
    const loggedInProfile = await request('/api/team/me', {}, login.cookie);
    assert.equal(loggedInProfile.payload.team_name, 'Tim Satu');
    const wrongCurrentPassword = await request('/api/team/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password: 'wrong-current-password', new_password: 'team-one-password-changed-123' })
    }, login.cookie);
    assert.equal(wrongCurrentPassword.response.status, 401);
    const changePassword = await request('/api/team/change-password', {
      method: 'POST',
      body: JSON.stringify({ current_password: 'team-one-password-123', new_password: 'team-one-password-changed-123' })
    }, login.cookie);
    assert.equal(changePassword.response.status, 200);
    assert.equal((await request('/api/team/me', {}, login.cookie)).response.status, 200);
    assert.equal((await request('/api/team/me', {}, firstCookie)).response.status, 401);

    const disabledForgotPassword = await request('/api/team/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ username: 'tim-satu' })
    });
    assert.equal(disabledForgotPassword.response.status, 410);
    const reset = await request('/api/team/reset-password', {
      method: 'POST',
      body: JSON.stringify({ password: 'team-one-password-new-123' })
    });
    assert.equal(reset.response.status, 410);
    const mainTeamPasswordReset = await request(`/api/admin/teams/${createdAccount.payload.team.id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ password: 'team-one-password-new-123' })
    }, adminLogin.cookie);
    assert.equal(mainTeamPasswordReset.response.status, 200);
    assert.equal((await request('/api/team/me', {}, login.cookie)).response.status, 401);
    const newPasswordLogin = await request('/api/team/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'tim-satu', password: 'team-one-password-new-123' })
    });
    assert.equal(newPasswordLogin.response.status, 200);
    const rosterImportDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    rosterImportDb.prepare('UPDATE events SET max_players_per_team=2 WHERE id=?').run(activityEventId);
    rosterImportDb.close();
    const beforeRosterImport = await request('/api/admin/data', {}, adminLogin.cookie);
    const approvedTeamForImport = beforeRosterImport.payload.event_teams.find(team =>
      team.event_id === activityEventId && team.team_account_id === teamPrivateProfile.payload.id
    );
    assert.ok(approvedTeamForImport);
    assert.equal(approvedTeamForImport.players[0].team_account_player_id, playerId);
    const adminTeamPlayers = await request('/api/admin/team-players', {}, adminLogin.cookie);
    const importPlayer = adminTeamPlayers.payload.find(player => player.id === incompletePlayerId);
    assert.ok(importPlayer);
    const otherTeamImportPlayer = await request('/api/team/players', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Pemain Tim Lain',
        number: 88,
        position: 'Flank',
        birth_place: 'Pontianak',
        birth_date: dateOnly(birthDateForAge16),
        nik: '9988776655443322'
      })
    }, legacyLogin.cookie);
    assert.equal(otherTeamImportPlayer.response.status, 201);
    const existingApprovedPlayers = approvedTeamForImport.players.map(player => ({
      id: player.id,
      team_account_player_id: player.team_account_player_id,
      name: player.name,
      number: player.number,
      position: player.position
    }));
    const approvedStaff = approvedTeamForImport.staff.map(member => ({
      id: member.id,
      name: member.name,
      role: member.role,
      position: member.position
    }));
    const invalidRosterImport = await request(`/api/admin/event-teams/${approvedTeamForImport.id}/roster`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: approvedTeamForImport.team_name,
        event_category: approvedTeamForImport.event_category,
        players: [
          ...existingApprovedPlayers,
          { team_account_player_id: 999999999, name: 'Pemain Asing', number: 44, position: 'Flank' }
        ],
        staff: approvedStaff
      })
    }, adminLogin.cookie);
    assert.equal(invalidRosterImport.response.status, 400);
    const crossTeamRosterImport = await request(`/api/admin/event-teams/${approvedTeamForImport.id}/roster`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: approvedTeamForImport.team_name,
        event_category: approvedTeamForImport.event_category,
        players: [
          ...existingApprovedPlayers,
          {
            team_account_player_id: otherTeamImportPlayer.payload.id,
            name: 'Pemain Tim Lain',
            number: 88,
            position: 'Flank'
          }
        ],
        staff: approvedStaff
      })
    }, adminLogin.cookie);
    assert.equal(crossTeamRosterImport.response.status, 400);
    const importedRosterPlayer = await request(`/api/admin/event-teams/${approvedTeamForImport.id}/roster`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: approvedTeamForImport.team_name,
        event_category: approvedTeamForImport.event_category,
        players: [
          ...existingApprovedPlayers,
          {
            team_account_player_id: importPlayer.id,
            name: importPlayer.name,
            number: importPlayer.number,
            position: importPlayer.position
          }
        ],
        staff: approvedStaff
      })
    }, adminLogin.cookie);
    assert.equal(importedRosterPlayer.response.status, 200, importedRosterPlayer.payload.error);
    const afterRosterImport = await request('/api/admin/data', {}, adminLogin.cookie);
    const importedTeam = afterRosterImport.payload.event_teams.find(team => team.id === approvedTeamForImport.id);
    const importedPlayer = importedTeam.players.find(player => player.team_account_player_id === importPlayer.id);
    assert.equal(importedPlayer.name, importPlayer.name);
    const deleteRegisteredEvent = await request(`/api/admin/events/${activityEventId}`, {
      method: 'DELETE'
    }, adminLogin.cookie);
    assert.equal(deleteRegisteredEvent.response.status, 200);
    assert.equal(fs.existsSync(path.join(dataDir, 'team-logos', logo.payload.logo_name)), true);
    assert.equal(fs.existsSync(path.join(dataDir, 'team-logos', playerPhoto.payload.photo_name)), true);
    const deleteVerifiedPlayer = await request(`/api/team/players/${playerId}`, {
      method: 'DELETE'
    }, newPasswordLogin.cookie);
    assert.equal(deleteVerifiedPlayer.response.status, 200);
    const profileAfterDelete = await request('/api/team/me', {}, newPasswordLogin.cookie);
    assert.equal(profileAfterDelete.payload.players.some(player => player.id === playerId), false);
    const deleteTeamAccount = await request(`/api/admin/teams/${createdAccount.payload.team.id}`, {
      method: 'DELETE'
    }, adminLogin.cookie);
    assert.equal(deleteTeamAccount.response.status, 200);
    assert.equal((await request('/api/team/me', {}, newPasswordLogin.cookie)).response.status, 401);
    const accountListAfterDelete = await request('/api/admin/teams', {}, adminLogin.cookie);
    assert.equal(accountListAfterDelete.payload.teams.some(team => team.id === createdAccount.payload.team.id), false);
    const logout = await request('/api/logout', { method: 'POST' }, newPasswordLogin.cookie);
    assert.equal(logout.response.status, 200);
    assert.equal((await request('/api/team/me', {}, newPasswordLogin.cookie)).response.status, 401);

    const home = await fetch(`${baseUrl}/`);
    const homeHtml = await home.text();
    assert.match(homeHtml, /id="teamLoginNav"/);
    assert.match(homeHtml, /id="teamProfileNav"/);
    assert.match(homeHtml, /id="teamLogoutNav"/);
    const teamPage = await fetch(`${baseUrl}/login-tim`);
    const teamHtml = await teamPage.text();
    assert.match(teamHtml, /<button class="admin-btn" type="submit">LOGIN AKUN TIM ↗<\/button>/);
    assert.match(teamHtml, /id="teamUsernameForm"/);
    assert.match(teamHtml, /id="loginUsername"/);
    assert.doesNotMatch(teamHtml, /forgotPassword|EMAIL AKUN TIM|KIRIM LINK RESET/);
    assert.doesNotMatch(teamHtml, /DAFTAR AKUN/);
    assert.match(teamHtml, /enterkeyhint="go"/);
    assert.match(teamHtml, /id="teamProfileView"/);
    assert.match(teamHtml, /id="teamManageView"/);
    assert.match(teamHtml, /id="teamTournamentView"/);
    assert.match(teamHtml, /id="playerNik"/);
    assert.match(teamHtml, /id="teamPasswordForm"/);
    assert.match(teamHtml, /id="profileTeamType"/);
    assert.match(teamHtml, /id="playerEditId"/);
    assert.match(teamHtml, /id="staffEditId"/);
    const page = await fetch(`${baseUrl}/tim`);
    assert.equal(page.status, 200);
    const directoryHtml = await page.text();
    assert.match(directoryHtml, /id="teamLoginNav"/);
    assert.match(directoryHtml, /id="teamProfileNav"/);
    assert.match(directoryHtml, /id="teamLogoutNav"/);
    assert.match(directoryHtml, /id="teamDirectoryView"/);
    assert.match(directoryHtml, /id="teamProfileView"/);
    assert.match(directoryHtml, /id="playerProfileDialog"/);
    assert.match(directoryHtml, /team-directory\.js\?v=\d+/);
    assert.match(directoryHtml, /href="\/#event">Event/);
    assert.doesNotMatch(directoryHtml, /LOGIN ADMIN|\/admin/);
    const adminPage = await fetch(`${baseUrl}/admin`);
    const adminHtml = await adminPage.text();
    assert.match(adminHtml, /data-panel="teamPlayersPanel"/);
    assert.match(adminHtml, /id="teamAccountCreateForm"/);
    assert.doesNotMatch(adminHtml, /accountEmail|EMAIL PEMULIHAN/);
    assert.match(adminHtml, /id="teamPlayerReviews"/);
    assert.doesNotMatch(adminHtml, /Pendaftaran tim lewat link|registrationEditor/);
    assert.match(adminHtml, /href="\/admin\.css\?v=\d+"/);
  } finally {
    child.kill();
    await once(child, 'exit').catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
