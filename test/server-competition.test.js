'use strict';

const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const ExcelJS = require('exceljs');

const root = path.join(__dirname, '..');

async function unusedPort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

test('stores group results, creates a bracket, and advances winners automatically', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifl-competition-test-'));
  const legacyDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
  legacyDb.exec(`CREATE TABLE competition_configs (
    event_id INTEGER NOT NULL,
    event_category TEXT NOT NULL,
    qualification_mode TEXT NOT NULL DEFAULT 'group_winners',
    best_runner_up_count INTEGER NOT NULL DEFAULT 0,
    group_stage_confirmed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (event_id, event_category)
  );
  CREATE TABLE participant_registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL,
    team_name TEXT NOT NULL,
    logo_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT
  );
  CREATE TABLE sponsors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    logo_name TEXT NOT NULL UNIQUE,
    link_url TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  legacyDb.close();
  const port = await unusedPort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      NODE_ENV: 'test',
      LINK_REGISTRATION_ENABLED: 'true',
      SESSION_SECRET: 'test-only-session-secret-with-more-than-32-characters',
      ADMIN_USERNAME: 'competition-test',
      ADMIN_PASSWORD: 'competition-test-password'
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
      if (child.exitCode !== null && child.exitCode !== undefined) throw new Error(`Test server exited unexpectedly on port ${port}:\n${logs}`);
      try {
        const response = await fetch(`${baseUrl}/api/session`);
        lastStatus = `HTTP ${response.status}`;
        if (response.ok) return;
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Test server did not start on port ${port} (${lastStatus}, pid ${child.pid}, exit ${child.exitCode}):\n${logs}`);
  }

  async function request(url, options = {}) {
    const response = await fetch(`${baseUrl}${url}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(options.method && options.method !== 'GET' ? { Origin: baseUrl } : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json();
    assert.equal(response.ok, true, payload.error || `HTTP ${response.status}`);
    return payload;
  }

  try {
    await waitUntilReady();
    const login = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
      body: JSON.stringify({ username: 'competition-test', password: 'competition-test-password' })
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get('set-cookie').split(';', 1)[0];

    await request('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        contact_phone: '6281111111111',
        contact_phone_2: '6282222222222'
      })
    });
    const publicSettings = await request('/api/public');
    assert.equal(publicSettings.settings.contact_phone, '6281111111111');
    assert.equal(publicSettings.settings.contact_phone_2, '6282222222222');

    const event = await request('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Test Turnamen',
        category: 'Turnamen',
        categories: ['Open'],
        start_date: '2026-10-29',
        end_date: '2026-10-31'
      })
    });
    const registrationLink = await request(`/api/admin/events/${event.id}/registration-link`, {
      method: 'PUT'
    });
    assert.match(registrationLink.token, /^[a-f0-9]{48}$/);
    const registrationPage = await fetch(`${baseUrl}/daftar/${registrationLink.token}`);
    assert.equal(registrationPage.status, 200);
    assert.match(await registrationPage.text(), /KIRIM PENDAFTARAN/);
    const registrationInfo = await request(`/api/public/registrations/${registrationLink.token}`);
    assert.equal(registrationInfo.event.title, 'Test Turnamen');
    assert.equal(Object.hasOwn(registrationInfo.event, 'registration_token'), false);

    const logo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=', 'base64');
    const emptySponsors = await request('/api/public');
    assert.deepEqual(emptySponsors.sponsors, []);
    const invalidSponsorUrl = new URLSearchParams({
      name: 'Sponsor Tidak Valid',
      link_url: 'javascript:alert(1)'
    });
    const invalidSponsorResponse = await fetch(`${baseUrl}/api/admin/sponsors?${invalidSponsorUrl}`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'image/png' },
      body: logo
    });
    assert.equal(invalidSponsorResponse.status, 400);
    const sponsorQuery = new URLSearchParams({
      name: 'Sponsor Uji',
      role: 'Official Sport Wear Partner',
      link_url: 'https://instagram.com/sponsor-uji'
    });
    const sponsor = await request(`/api/admin/sponsors?${sponsorQuery}`, {
      method: 'POST',
      body: logo,
      headers: { 'Content-Type': 'image/png' }
    });
    assert.equal(sponsor.name, 'Sponsor Uji');
    assert.equal(sponsor.role, 'Official Sport Wear Partner');
    assert.equal(sponsor.link_url, 'https://instagram.com/sponsor-uji');
    assert.equal((await fetch(`${baseUrl}/team-logos/${sponsor.logo_name}`)).status, 200);
    assert.equal((await request('/api/public')).sponsors[0].id, sponsor.id);
    assert.equal((await request('/api/public')).sponsors[0].role, 'Official Sport Wear Partner');
    assert.equal((await request('/api/admin/data')).sponsors[0].name, 'Sponsor Uji');
    await request(`/api/admin/sponsors/${sponsor.id}`, { method: 'DELETE' });
    assert.deepEqual((await request('/api/public')).sponsors, []);
    assert.equal((await fetch(`${baseUrl}/team-logos/${sponsor.logo_name}`)).status, 404);

    const submitRegistration = (teamName = 'Tim Pendaftar') => fetch(
      `${baseUrl}/api/public/registrations/${registrationLink.token}?team_name=${encodeURIComponent(teamName)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', Origin: baseUrl },
        body: logo
      }
    );
    const submitted = await submitRegistration();
    assert.equal(submitted.status, 201);
    const submittedRegistration = await submitted.json();
    assert.match(submittedRegistration.message, /menunggu persetujuan/);
    assert.equal(Object.hasOwn(submittedRegistration, 'roster_url'), false);
    assert.equal((await submitRegistration()).status, 201);
    const rejectedSubmission = await submitRegistration('Tim Ditolak');
    assert.equal(rejectedSubmission.status, 201);
    assert.equal((await fetch(`${baseUrl}/roster/${'a'.repeat(48)}`)).status, 404);

    let registrations = await request('/api/admin/data');
    const registration = registrations.participant_registrations.find(item => item.team_name === 'Tim Pendaftar');
    assert.equal(registration.status, 'pending');
    assert.equal(registrations.events.find(item => item.id === event.id).pending_registration_count, 3);
    const privateEventData = await request(`/api/public/events/${event.id}`);
    assert.equal(privateEventData.participants.length, 0);

    await request(`/api/admin/participant-registrations/${registration.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'approved' })
    });
    const rejectedRegistration = registrations.participant_registrations.find(item => item.team_name === 'Tim Ditolak');
    await request(`/api/admin/participant-registrations/${rejectedRegistration.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'rejected' })
    });
    const registrationsAfterRejection = await request('/api/admin/data');
    assert.ok(!registrationsAfterRejection.participant_registrations.some(item => item.id === rejectedRegistration.id));
    assert.equal((await fetch(`${baseUrl}/team-logos/${encodeURIComponent(rejectedRegistration.logo_name)}`)).status, 404);
    assert.equal(Object.hasOwn(registrationsAfterRejection, 'team_roster_submissions'), false);
    assert.equal((await fetch(`${baseUrl}/api/public/registrations/${registrationLink.token}`)).status, 200);
    const approvedEvent = await request(`/api/public/events/${event.id}`);
    assert.equal(approvedEvent.participants[0].name, 'Tim Pendaftar');

    const rosterMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: event.id,
        event_category: 'Open',
        match_date: '2026-10-29',
        home_team: 'Tim Manual',
        away_team: 'Tim Pendaftar',
        phase: 'other'
      })
    });
    let adminDataWithRoster = await request('/api/admin/data');
    const rosterTeam = adminDataWithRoster.event_teams.find(team => team.team_name === 'Tim Pendaftar');
    assert.equal(rosterTeam.logo_name, registration.logo_name);
    let rosterMatchData = adminDataWithRoster.matches.find(match => match.id === rosterMatch.id);
    assert.equal(rosterMatchData.away_logo, registration.logo_name);
    assert.equal(rosterMatchData.home_logo, null);
    await request(`/api/admin/matches/${rosterMatch.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        event_id: event.id,
        event_category: 'Open',
        match_date: '2026-10-29',
        home_team: 'Tim Pendaftar',
        away_team: 'Tim Manual',
        phase: 'other'
      })
    });
    adminDataWithRoster = await request('/api/admin/data');
    rosterMatchData = adminDataWithRoster.matches.find(match => match.id === rosterMatch.id);
    assert.equal(rosterMatchData.home_logo, registration.logo_name);
    assert.equal(rosterMatchData.away_logo, null);

    const exportResponse = await fetch(`${baseUrl}/api/admin/events/${event.id}/participants/export`, {
      headers: { Cookie: cookie }
    });
    assert.equal(exportResponse.status, 200);
    const exported = new ExcelJS.Workbook();
    await exported.xlsx.load(Buffer.from(await exportResponse.arrayBuffer()));
    assert.equal(exported.getWorksheet('Peserta').getRow(2).getCell(1).value, 'Tim Pendaftar');
    assert.equal(exported.getWorksheet('Peserta').getRow(3).getCell(1).value, 'Tim Pendaftar');
    assert.equal(exported.getWorksheet('Peserta').getImages().length, 2);
    await request(`/api/admin/participant-registrations/${registration.id}`, { method: 'DELETE' });
    const eventAfterTeamRemoval = await request(`/api/public/events/${event.id}`);
    assert.equal(eventAfterTeamRemoval.participants.length, 0);
    assert.ok((await request('/api/admin/data')).matches.some(match => match.id === rosterMatch.id));

    const participantTemplateResponse = await fetch(`${baseUrl}/api/admin/participants/template`, {
      headers: { Cookie: cookie }
    });
    assert.equal(participantTemplateResponse.status, 404);
    const participantImportResponse = await fetch(
      `${baseUrl}/api/admin/events/${event.id}/participants/import`,
      {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: baseUrl,
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        },
        body: Buffer.alloc(0)
      }
    );
    assert.equal(participantImportResponse.status, 404);

    const rotatedLink = await request(`/api/admin/events/${event.id}/registration-link`, { method: 'PUT' });
    const oldLinkInfo = await fetch(`${baseUrl}/api/public/registrations/${registrationLink.token}`);
    assert.equal(oldLinkInfo.status, 404);
    const revoked = await fetch(`${baseUrl}/api/admin/events/${event.id}/registration-link`, {
      method: 'DELETE',
      headers: { Cookie: cookie, Origin: baseUrl }
    });
    assert.equal(revoked.status, 200);
    assert.equal((await fetch(`${baseUrl}/api/public/registrations/${rotatedLink.token}`)).status, 404);

    await request('/api/admin/competition-settings', {
      method: 'PUT',
      body: JSON.stringify({
        event_id: event.id,
        event_category: 'Open',
        qualification_mode: 'top_two',
        best_runner_up_count: 1
      })
    });

    async function addGroupMatch(group, home, away, homeScore, awayScore) {
      return request('/api/admin/matches', {
        method: 'POST',
        body: JSON.stringify({
          event_id: event.id,
          event_category: 'Open',
          match_date: '2026-10-29',
          home_team: home,
          away_team: away,
          home_score: homeScore,
          away_score: awayScore,
          status: 'Selesai',
          phase: 'group',
          group_name: group,
          round_name: `Grup ${group}`
        })
      });
    }

    await addGroupMatch('A', 'A1', 'A2', 2, 1);
    const finalGroupMatch = await addGroupMatch('B', 'B1', 'B2', 0, 1);
    const adminData = await request('/api/admin/data');
    assert.equal(adminData.competition_configs[0].qualification_mode, 'top_two');
    assert.equal(adminData.competition_configs[0].competition_format, 'groups');
    assert.deepEqual(adminData.matches.filter(match => match.phase === 'group').map(match => [match.phase, match.group_name, match.status, match.home_score, match.away_score]), [
      ['group', 'B', 'Selesai', 0, 1],
      ['group', 'A', 'Selesai', 2, 1]
    ]);
    assert.equal(finalGroupMatch.generated, false);
    const confirmed = await request('/api/admin/competition-settings', {
      method: 'PUT',
      body: JSON.stringify({
        event_id: event.id,
        event_category: 'Open',
        qualification_mode: 'top_two',
        best_runner_up_count: 1,
        group_stage_confirmed: true
      })
    });
    assert.equal(confirmed.generated, true);

    let data = await request(`/api/public/events/${event.id}`);
    assert.equal(Object.hasOwn(data.standings, 'Open'), false);
    await request('/api/admin/standings', {
      method: 'PUT',
      body: JSON.stringify({ event_id: event.id, event_category: 'Open', status: 'published' })
    });
    data = await request(`/api/public/events/${event.id}`);
    assert.equal(data.standings.Open[0].name, 'Liga');
    assert.equal(data.standings.Open[0].teams[0].team, 'A1');
    await request('/api/admin/standings', {
      method: 'PUT',
      body: JSON.stringify({ event_id: event.id, event_category: 'Open', status: 'draft' })
    });
    data = await request(`/api/public/events/${event.id}`);
    assert.equal(Object.hasOwn(data.standings, 'Open'), false);
    await request('/api/admin/standings', {
      method: 'PUT',
      body: JSON.stringify({ event_id: event.id, event_category: 'Open', status: 'published' })
    });
    let bracket = data.matches.filter(match => match.generated_bracket);
    assert.equal(bracket.length, 3);
    const semifinals = bracket.filter(match => match.bracket_round === 1);

    for (const [index, match] of semifinals.entries()) {
      const tied = index === 1;
      await request(`/api/admin/matches/${match.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          event_id: event.id,
          event_category: 'Open',
          match_date: '2026-10-30',
          home_team: match.home_team,
          away_team: match.away_team,
          home_score: tied ? 1 : 2,
          away_score: tied ? 1 : 0,
          home_penalty_score: tied ? 4 : '',
          away_penalty_score: tied ? 3 : '',
          venue: 'GOR Test',
          status: 'Selesai'
        })
      });
    }
    data = await request(`/api/public/events/${event.id}`);
    const final = data.matches.find(match => match.generated_bracket && match.bracket_round === 2);
    assert.equal(final.home_team, 'A1');
    assert.equal(final.away_team, 'B2');

    await request(`/api/admin/matches/${finalGroupMatch.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        event_id: event.id,
        event_category: 'Open',
        match_date: '2026-10-29',
        home_team: 'B1',
        away_team: 'B2',
        home_score: 2,
        away_score: 0,
        status: 'Selesai',
        phase: 'group',
        group_name: 'B',
        round_name: 'Grup B'
      })
    });
    data = await request(`/api/public/events/${event.id}`);
    bracket = data.matches.filter(match => match.generated_bracket);
    assert.ok(bracket.every(match => match.home_score === null && match.away_score === null));

    const studentEvent = await request('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'IFL Student Series 7 Test',
        category: 'Turnamen',
        categories: ['SMA'],
        start_date: '2027-01-01',
        end_date: '2027-01-01'
      })
    });
    const smaTeamsForPlayoff = Array.from({ length: 16 }, (_, index) => `SMA Test ${index + 1}`);
    for (let index = 0; index < 8; index++) {
      await request('/api/admin/matches', {
        method: 'POST',
        body: JSON.stringify({
          event_id: studentEvent.id,
          event_category: 'SMA',
          match_date: '2027-01-01',
          home_team: smaTeamsForPlayoff[index],
          away_team: smaTeamsForPlayoff[index + 8],
          home_score: 1,
          away_score: 0,
          status: 'Selesai',
          phase: 'league',
          round_name: 'Liga'
        })
      });
    }
    const prepared = await request(`/api/admin/events/${studentEvent.id}/prepare-playoff-matches`, {
      method: 'POST',
      body: JSON.stringify({ event_category: 'SMA' })
    });
    assert.deepEqual(prepared, { ok: true, created: 12, existing: 0, total: 12 });
    const preparedAgain = await request(`/api/admin/events/${studentEvent.id}/prepare-playoff-matches`, {
      method: 'POST',
      body: JSON.stringify({ event_category: 'SMA' })
    });
    assert.deepEqual(preparedAgain, { ok: true, created: 0, existing: 12, total: 12 });
    let preparedMatches = (await request('/api/admin/data')).matches
      .filter(match => match.event_id === studentEvent.id);
    assert.equal(preparedMatches.filter(match => match.round_name === 'Playoff').length, 4);
    assert.equal(preparedMatches.filter(match => match.round_name === 'Perebutan Juara 3').length, 1);
    const saveKnockoutResult = async match => {
      await request(`/api/admin/matches/${match.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          event_id: studentEvent.id,
          event_category: 'SMA',
          match_date: '2027-01-01',
          home_team: match.home_team,
          away_team: match.away_team,
          home_score: 2,
          away_score: 1,
          status: 'Selesai',
          phase: 'knockout',
          round_name: match.round_name
        })
      });
    };
    for (const match of preparedMatches.filter(match => match.round_name === 'Playoff')) {
      await saveKnockoutResult(match);
    }
    preparedMatches = (await request('/api/admin/data')).matches
      .filter(match => match.event_id === studentEvent.id);
    const refreshed = await request(`/api/admin/events/${studentEvent.id}/prepare-playoff-matches`, {
      method: 'POST',
      body: JSON.stringify({ event_category: 'SMA' })
    });
    assert.deepEqual(refreshed, { ok: true, created: 0, existing: 12, total: 12 });
    preparedMatches = (await request('/api/admin/data')).matches
      .filter(match => match.event_id === studentEvent.id);
    const quarterFinals = preparedMatches.filter(match => match.round_name === 'Perempat Final');
    assert.ok(quarterFinals.every(match => !match.home_team.startsWith('Pemenang Playoff') &&
      !match.away_team.startsWith('Pemenang Playoff')));
    assert.deepEqual(quarterFinals.sort((first, second) =>
      first.bracket_position - second.bracket_position
    ).map(match => [match.home_team, match.away_team]), [
      ['SMA Test 1', 'SMA Test 5'],
      ['SMA Test 4', 'SMA Test 8'],
      ['SMA Test 2', 'SMA Test 6'],
      ['SMA Test 3', 'SMA Test 7']
    ]);
    for (const match of quarterFinals) await saveKnockoutResult(match);
    preparedMatches = (await request('/api/admin/data')).matches
      .filter(match => match.event_id === studentEvent.id);
    for (const match of preparedMatches.filter(match => match.round_name === 'Semifinal')) {
      await saveKnockoutResult(match);
    }
    preparedMatches = (await request('/api/public/events/' + studentEvent.id)).matches;
    assert.equal(preparedMatches.find(match => match.round_name === 'Playoff').home_score, 2);
    assert.equal(preparedMatches.find(match => match.round_name === 'Perempat Final').away_score, 1);
    const semiFinalOne = preparedMatches.find(match => match.round_name === 'Semifinal' && match.bracket_position === 1);
    const thirdPlace = preparedMatches.find(match => match.round_name === 'Perebutan Juara 3');
    assert.equal(thirdPlace.home_team, semiFinalOne.away_team);
    assert.equal(thirdPlace.away_team, preparedMatches.find(match =>
      match.round_name === 'Semifinal' && match.bracket_position === 2
    ).away_team);

    const sd12Event = await request('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'IFL Student Series 7 SD 1-2 Test',
        category: 'Turnamen',
        categories: ['SD 1-2'],
        start_date: '2027-01-01',
        end_date: '2027-01-02'
      })
    });
    const sd12Teams = Array.from({ length: 16 }, (_, index) => `Team ${String(index + 1).padStart(2, '0')}`);
    for (let index = 0; index < 8; index++) {
      await request('/api/admin/matches', {
        method: 'POST',
        body: JSON.stringify({
          event_id: sd12Event.id,
          event_category: 'SD 1-2',
          match_date: '2027-01-01',
          home_team: sd12Teams[index],
          away_team: sd12Teams[index + 8],
          home_score: 1,
          away_score: 0,
          status: 'Selesai',
          phase: 'group',
          group_name: 'A',
          round_name: 'GRUP A'
        })
      });
    }
    const sd12PlayoffIds = [];
    for (let index = 0; index < 4; index++) {
      const fixture = await request('/api/admin/matches', {
        method: 'POST',
        body: JSON.stringify({
          event_id: sd12Event.id,
          event_category: 'SD 1-2',
          match_date: '2027-01-02',
          match_time: `0${7 + Math.floor(index / 2)}:${index % 2 ? '30' : '00'}`,
          home_team: sd12Teams[index + 4],
          away_team: sd12Teams[11 - index],
          status: 'Terjadwal',
          round_name: 'Playoff',
          phase: 'knockout'
        })
      });
      sd12PlayoffIds.push(fixture.id);
    }
    const preparedSd12 = await request(`/api/admin/events/${sd12Event.id}/prepare-playoff-matches`, {
      method: 'POST',
      body: JSON.stringify({ event_category: 'SD 1-2' })
    });
    assert.deepEqual(preparedSd12, { ok: true, created: 8, existing: 4, total: 12 });
    const sd12Bracket = (await request('/api/admin/data')).matches
      .filter(match => match.event_id === sd12Event.id && match.phase === 'knockout');
    assert.equal(sd12Bracket.length, 12);
    assert.ok(sd12PlayoffIds.every(id =>
      sd12Bracket.find(match => match.id === id)?.generated_bracket === 1
    ));

    const topscorerStudentEvent = await request('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'IFL Student Series 7 Tops Test',
        category: 'Turnamen',
        categories: ['SD 1-2'],
        start_date: '2027-01-01',
        end_date: '2027-01-01'
      })
    });
    const topscorerFixtures = [
      { phase: 'knockout', round: 'Playoff', name: 'Pencetak Playoff', team: 'Tim Playoff' },
      { phase: 'knockout', round: 'Babak 16 Besar', name: 'Pencetak Lolos', team: 'Tim Pencetak Lolos' },
      { phase: 'knockout', round: 'Perempat Final', name: 'Pencetak Perempat', team: 'Tim Perempat' },
      { phase: 'knockout', round: 'Semifinal', name: 'Pencetak Semifinal', team: 'Tim Semifinal' },
      { phase: 'knockout', round: 'Final', name: 'Pencetak Lolos', team: 'Tim Pencetak Lolos' },
      { phase: 'knockout', round: 'Perebutan Juara 3', name: 'Pencetak Juara 3', team: 'Tim Juara 3' },
      { phase: 'group', round: 'Grup A', name: 'Pencetak Grup', team: 'Tim Grup' },
      { phase: 'league', round: 'Liga', name: 'Pencetak Liga', team: 'Tim Liga' }
    ];
    for (const [index, fixture] of topscorerFixtures.entries()) {
      await request('/api/admin/matches', {
        method: 'POST',
        body: JSON.stringify({
          event_id: topscorerStudentEvent.id,
          event_category: 'SD 1-2',
          match_date: '2027-01-01',
          home_team: fixture.team,
          away_team: `Lawan ${index + 1}`,
          home_score: 1,
          away_score: 0,
          status: 'Selesai',
          phase: fixture.phase,
          round_name: fixture.round,
          scorers: {
            home: [{ player_name: fixture.name, goals: 1 }],
            away: []
          }
        })
      });
    }
    const studentTopscorer = await request(`/api/public/events/${topscorerStudentEvent.id}`);
    assert.deepEqual(
      studentTopscorer.leaderboard['SD 1-2'].map(row => `${row.name}:${row.goals}`).sort(),
      ['Pencetak Lolos:2', 'Pencetak Perempat:1', 'Pencetak Semifinal:1'].sort()
    );

    const formatEvent = await request('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Format Liga Test',
        category: 'Turnamen',
        categories: ['Pelajar', 'Community Shield'],
        start_date: '2026-10-29',
        end_date: '2026-10-31'
      })
    });
    async function setFormat(category, format, confirmed = false) {
      return request('/api/admin/competition-settings', {
        method: 'PUT',
        body: JSON.stringify({
          event_id: formatEvent.id,
          event_category: category,
          competition_format: format,
          qualification_mode: 'group_winners',
          best_runner_up_count: 0,
          group_stage_confirmed: confirmed
        })
      });
    }
    async function addLeagueMatch(category, home, away) {
      await request('/api/admin/matches', {
        method: 'POST',
        body: JSON.stringify({
          event_id: formatEvent.id,
          event_category: category,
          match_date: '2026-10-29',
          home_team: home,
          away_team: away,
          home_score: 0,
          away_score: 0,
          status: 'Selesai',
          phase: 'group'
        })
      });
    }

    const incompleteStudentBracket = await setFormat('Pelajar', 'student_24', true);
    assert.equal(incompleteStudentBracket.generated, false);
    assert.match(incompleteStudentBracket.warning, /semua hasil fase grup lengkap/);
    await setFormat('Pelajar', 'student_24');
    const studentTeams = Array.from({ length: 24 }, (_, index) => `Pelajar ${String(index + 1).padStart(2, '0')}`);
    let studentRotation = [...studentTeams];
    for (let round = 0; round < 3; round++) {
      for (let index = 0; index < studentRotation.length / 2; index++) {
        await addLeagueMatch('Pelajar', studentRotation[index], studentRotation[studentRotation.length - index - 1]);
      }
      studentRotation = [studentRotation[0], studentRotation[studentRotation.length - 1], ...studentRotation.slice(1, -1)];
    }
    const studentBracketResult = await setFormat('Pelajar', 'student_24', true);
    assert.equal(studentBracketResult.generated, true);
    await request('/api/admin/standings', {
      method: 'PUT',
      body: JSON.stringify({ event_id: formatEvent.id, event_category: 'Pelajar', status: 'published' })
    });
    data = await request(`/api/public/events/${formatEvent.id}`);
    assert.equal(data.standings.Pelajar.length, 1);
    assert.equal(data.standings.Pelajar[0].name, 'Liga');
    assert.equal(data.standings.Pelajar[0].teams.length, 24);
    assert.ok(data.standings.Pelajar[0].teams.every(team => team.played === 3));
    const studentBracket = data.matches.filter(match => match.generated_bracket && match.event_category === 'Pelajar');
    assert.deepEqual([1, 2, 3, 4, 5].map(round => studentBracket.filter(match => match.bracket_round === round).length), [8, 8, 4, 2, 1]);
    assert.equal(studentBracket.find(match => match.bracket_round === 1).round_name, 'Playoff');
    assert.equal(studentBracket.find(match => match.bracket_round === 2).round_name, 'Babak 16 Besar');
    const studentPlayoffPairs = studentBracket.filter(match => match.bracket_round === 1).map(match => [
      Number(match.home_team.match(/\d+$/)[0]),
      Number(match.away_team.match(/\d+$/)[0])
    ].sort((a, b) => a - b).join('-')).sort();
    assert.deepEqual(studentPlayoffPairs, ['9-24', '10-23', '11-22', '12-21', '13-20', '14-19', '15-18', '16-17'].sort());
    assert.ok(studentBracket.filter(match => match.bracket_round === 2).every(match =>
      [match.home_qualifier_seed, match.away_qualifier_seed].some(seed => seed >= 1 && seed <= 8)
    ));

    await setFormat('Community Shield', 'community_shield');
    const shieldTeams = Array.from({ length: 8 }, (_, index) => `Shield ${String(index + 1).padStart(2, '0')}`);
    let shieldRotation = [...shieldTeams];
    for (let round = 0; round < 7; round++) {
      for (let index = 0; index < shieldRotation.length / 2; index++) {
        await addLeagueMatch('Community Shield', shieldRotation[index], shieldRotation[shieldRotation.length - index - 1]);
      }
      shieldRotation = [shieldRotation[0], shieldRotation[shieldRotation.length - 1], ...shieldRotation.slice(1, -1)];
    }
    const shieldBracketResult = await setFormat('Community Shield', 'community_shield', true);
    assert.equal(shieldBracketResult.generated, true);
    await request('/api/admin/standings', {
      method: 'PUT',
      body: JSON.stringify({ event_id: formatEvent.id, event_category: 'Community Shield', status: 'published' })
    });
    data = await request(`/api/public/events/${formatEvent.id}`);
    assert.equal(data.standings['Community Shield'][0].teams.length, 8);
    const shieldBracket = data.matches.filter(match => match.generated_bracket && match.event_category === 'Community Shield');
    const shieldPairs = shieldBracket.filter(match => match.bracket_round === 1).map(match => [
      Number(match.home_team.match(/\d+$/)[0]),
      Number(match.away_team.match(/\d+$/)[0])
    ].sort((a, b) => a - b).join('-')).sort();
    assert.deepEqual(shieldPairs, ['1-8', '2-7', '3-6', '4-5']);

    const blankGroupEvent = await request('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Grup Tanpa Nama Test',
        category: 'Turnamen',
        categories: ['Open'],
        start_date: '2026-10-29'
      })
    });
    const blankGroupMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: blankGroupEvent.id,
        event_category: 'Open',
        match_date: '2026-10-29',
        home_team: 'Tim Satu',
        away_team: 'Tim Dua',
        home_score: 2,
        away_score: 1,
        status: 'Selesai',
        phase: 'group',
        group_name: ''
      })
    });
    assert.ok(blankGroupMatch.id);
    const blankGroupData = await request(`/api/public/events/${blankGroupEvent.id}`);
    assert.equal(Object.hasOwn(blankGroupData.standings, 'Open'), false);
    await request('/api/admin/standings', {
      method: 'PUT',
      body: JSON.stringify({ event_id: blankGroupEvent.id, event_category: 'Open', status: 'published' })
    });
    const publishedBlankGroupData = await request(`/api/public/events/${blankGroupEvent.id}`);
    assert.equal(publishedBlankGroupData.standings.Open.length, 1);
    assert.equal(publishedBlankGroupData.standings.Open[0].name, 'Liga');
    assert.deepEqual(publishedBlankGroupData.standings.Open[0].teams.map(team => team.team), ['Tim Satu', 'Tim Dua']);

    const rosterEvent = await request('/api/admin/events', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Event Roster Test',
        categories: ['Open', 'U-15'],
        start_date: '2026-10-29'
      })
    });
    const rosterLink = await request(`/api/admin/events/${rosterEvent.id}/registration-link`, {
      method: 'PUT'
    });
    const rosterSubmitted = await fetch(
      `${baseUrl}/api/public/registrations/${rosterLink.token}?team_name=${encodeURIComponent('Tim Foto')}&event_category=U-15&require_roster=1`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', Origin: baseUrl },
        body: logo
      }
    );
    assert.equal(rosterSubmitted.status, 201);
    const rosterRegistration = await rosterSubmitted.json();
    const incompleteApproval = await fetch(
      `${baseUrl}/api/admin/participant-registrations/${rosterRegistration.registration_id}`,
      {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: baseUrl,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ status: 'approved' })
      }
    );
    assert.equal(incompleteApproval.status, 409);
    for (const [kind, index] of [['player', 0], ['staff', 0], ['staff', 1]]) {
      await request(`/api/public/registrations/${rosterLink.token}/${rosterRegistration.registration_id}/photos/${kind}/${index}`, {
        method: 'PUT',
        body: logo,
        headers: { 'Content-Type': 'image/png' }
      });
    }
    await request(`/api/public/registrations/${rosterLink.token}/${rosterRegistration.registration_id}/roster`, {
      method: 'PUT',
      body: JSON.stringify({
        event_category: 'U-15',
        players: [{
          name: 'Pemain Utama', number: 9999, position: 'Flank',
          birth_info: 'Pontianak, 20 April 2009'
        }],
        staff: [
          { name: 'Pelatih Utama', role: 'Pelatih', position: 'Pelatih kepala' },
          { name: 'Ofisial Utama', role: 'Ofisial', position: 'Manajer tim' }
        ]
      })
    });
    await request(`/api/admin/participant-registrations/${rosterRegistration.registration_id}/edit`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: 'tim foto edit',
        event_category: 'Open',
        players: [{
          name: 'pemain hasil edit', number: 11, position: 'anchor',
          birth_info: 'Singkawang, 21 Mei 2008'
        }],
        staff: [
          { name: 'pelatih hasil edit', role: 'Pelatih', position: 'pelatih kepala' },
          { name: 'ofisial hasil edit', role: 'Ofisial', position: 'manajer tim' }
        ]
      })
    });
    await request(`/api/admin/participant-registrations/${rosterRegistration.registration_id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'approved' })
    });
    const rosterPublicData = await request(`/api/public/events/${rosterEvent.id}`);
    const approvedTeam = rosterPublicData.participants[0];
    assert.equal(approvedTeam.name, 'Tim Foto Edit');
    assert.equal(approvedTeam.event_category, 'Open');
    assert.equal(approvedTeam.players[0].name, 'Pemain Hasil Edit');
    assert.equal(approvedTeam.players[0].number, 11);
    assert.equal(approvedTeam.players[0].position, 'Anchor');
    assert.equal(approvedTeam.players[0].birth_info, 'Singkawang, 21 Mei 2008');
    assert.ok(approvedTeam.players[0].photo);
    assert.equal(approvedTeam.staff[1].name, 'Ofisial Hasil Edit');
    assert.equal(approvedTeam.staff[1].position, 'Manajer Tim');
    assert.equal((await fetch(`${baseUrl}/team-logos/${approvedTeam.players[0].photo}`)).status, 200);
    const participantsExportResponse = await fetch(
      `${baseUrl}/api/admin/events/${rosterEvent.id}/participants/export`,
      { headers: { Cookie: cookie } }
    );
    assert.equal(participantsExportResponse.status, 200);
    const participantsWorkbook = new ExcelJS.Workbook();
    await participantsWorkbook.xlsx.load(Buffer.from(await participantsExportResponse.arrayBuffer()));
    assert.equal(participantsWorkbook.getWorksheet('Peserta').getCell('A2').value, 'Tim Foto Edit');
    const categorySheet = participantsWorkbook.getWorksheet('Open');
    assert.equal(categorySheet.getCell('A1').value, 'Event Roster Test · Open');
    assert.equal(categorySheet.getCell('B2').value, 'Tim Foto Edit');
    assert.equal(categorySheet.getCell('B6').value, 'Pemain Hasil Edit');
    assert.equal(categorySheet.getCell('E6').value, 'Singkawang, 21 Mei 2008');
    assert.ok(categorySheet.getCell('F6').value);
    assert.equal(categorySheet.getImages().length, 4);
    assert.equal(categorySheet.getCell('B9').value, 'Pelatih Hasil Edit');
    await request(`/api/admin/participant-registrations/${rosterRegistration.registration_id}/edit`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: 'Tim Foto Edit',
        event_category: 'Open',
        players: [{ name: 'Pemain Hasil Edit', number: 11, position: 'Anchor', birth_info: '' }],
        staff: [
          { name: 'Pelatih Hasil Edit', role: 'Pelatih', position: 'Pelatih Kepala' },
          { name: 'Ofisial Hasil Edit', role: 'Ofisial', position: 'Manajer Tim' }
        ]
      })
    });
    const rosterWithoutBirthInfo = await request(`/api/public/events/${rosterEvent.id}`);
    assert.equal(rosterWithoutBirthInfo.participants[0].players[0].birth_info, '');
    await request(`/api/admin/participant-registrations/${rosterRegistration.registration_id}/edit`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: 'Tim Foto Edit',
        event_category: 'Open',
        players: [{
          name: 'Pemain Hasil Edit', number: 11, position: 'Anchor',
          birth_info: 'pontianak, 20 APRIL 2008'
        }],
        staff: [
          { name: 'Pelatih Hasil Edit', role: 'Pelatih', position: 'Pelatih Kepala' },
          { name: 'Ofisial Hasil Edit', role: 'Ofisial', position: 'Manajer Tim' }
        ]
      })
    });
    const rosterWithBirthInfo = await request(`/api/public/events/${rosterEvent.id}`);
    assert.equal(rosterWithBirthInfo.participants[0].players[0].birth_info, 'Pontianak, 20 April 2008');

    const invalidScorerMatch = await fetch(`${baseUrl}/api/admin/matches`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: baseUrl,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'U-15',
        match_date: '2026-10-30',
        home_team: 'Tim Foto Edit',
        away_team: 'Tim Lawan',
        home_score: 2,
        away_score: 0,
        status: 'Selesai',
        phase: 'group',
        scorers: {
          home: [{ player_id: approvedTeam.players[0].id, goals: 1 }],
          away: []
        }
      })
    });
    assert.equal(invalidScorerMatch.status, 400);
    const invalidCardMatch = await fetch(`${baseUrl}/api/admin/matches`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: baseUrl,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-10-30',
        home_team: 'Tim Foto Edit',
        away_team: 'Tim Lawan',
        home_score: 1,
        away_score: 0,
        status: 'Selesai',
        phase: 'other',
        cards: {
          home: [{ player_id: approvedTeam.players[0].id, type: 'blue' }],
          away: []
        }
      })
    });
    assert.equal(invalidCardMatch.status, 400);
    const scorerMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-10-30',
        home_team: 'Tim Foto Edit',
        away_team: 'Tim Lawan',
        home_score: 2,
        away_score: 0,
        status: 'Selesai',
        phase: 'group',
        scorers: {
          home: [
            { player_id: approvedTeam.players[0].id, goals: 1, minute: 5, half: 'first' },
            { player_id: approvedTeam.players[0].id, goals: 1, minute: 23, half: 'second' }
          ],
          away: []
        },
        cards: {
          home: [{ player_id: approvedTeam.players[0].id, type: 'yellow', minute: 18, half: 'second' }],
          away: []
        },
        man_of_match_player_id: approvedTeam.players[0].id
      })
    });
    await request(`/api/admin/matches/${scorerMatch.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-10-30',
        home_team: 'Tim Foto Edit',
        away_team: 'Tim Lawan',
        home_score: 2,
        away_score: 0,
        status: 'Selesai',
        phase: 'group',
        scorers: {
          home: [
            { player_id: approvedTeam.players[0].id, goals: 1, minute: 5, half: 'first' },
            { player_id: approvedTeam.players[0].id, goals: 1, minute: 23, half: 'second' }
          ],
          away: []
        },
        cards: {
          home: [{ player_id: approvedTeam.players[0].id, type: 'yellow', minute: 18, half: 'second' }],
          away: []
        },
        man_of_match_player_id: approvedTeam.players[0].id
      })
    });
    const matchWithCard = (await request('/api/public/events/' + rosterEvent.id))
      .matches.find(match => match.id === scorerMatch.id);
    assert.equal(matchWithCard.cards.home[0].type, 'yellow');
    assert.equal(matchWithCard.cards.home[0].minute, 18);
    assert.equal(matchWithCard.cards.home[0].half, 'second');
    assert.equal(matchWithCard.scorers.home.length, 2);
    assert.deepEqual(matchWithCard.scorers.home.map(scorer => [scorer.minute, scorer.half, scorer.goals]), [
      [5, 'first', 1],
      [23, 'second', 1]
    ]);
    assert.equal(matchWithCard.man_of_match.name, 'Pemain Hasil Edit');
    assert.equal(matchWithCard.man_of_match.photo, approvedTeam.players[0].photo);
    const categoryChangeWithFixtures = await fetch(
      `${baseUrl}/api/admin/participant-registrations/${rosterRegistration.registration_id}/edit`,
      {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: baseUrl,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          team_name: 'Tim Foto Edit',
          event_category: 'U-15',
          players: [{ name: 'Pemain Hasil Edit', number: 11, position: 'Anchor' }],
          staff: [
            { name: 'Pelatih Hasil Edit', role: 'Pelatih', position: 'Pelatih Kepala' },
            { name: 'Ofisial Hasil Edit', role: 'Ofisial', position: 'Manajer Tim' }
          ]
        })
      }
    );
    assert.equal(categoryChangeWithFixtures.status, 409);
    await request(`/api/admin/participant-registrations/${rosterRegistration.registration_id}/edit`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: 'tim foto diperbarui',
        event_category: 'Open',
        players: [{ name: 'pemain setelah edit', number: 9999, position: 'anchor' }],
        staff: [
          { name: 'pelatih setelah edit', role: 'Pelatih', position: 'pelatih kepala' },
          { name: 'ofisial setelah edit', role: 'Ofisial', position: 'manajer tim' }
        ]
      })
    });
    const rosterLeaderboard = await request(`/api/public/events/${rosterEvent.id}`);
    assert.deepEqual(rosterLeaderboard.leaderboard.Open, []);
    const editedTeam = rosterLeaderboard.participants[0];
    const preservedMatch = rosterLeaderboard.matches.find(match => match.id === scorerMatch.id);
    assert.equal(editedTeam.name, 'Tim Foto Diperbarui');
    assert.equal(editedTeam.players[0].name, 'Pemain Setelah Edit');
    assert.equal(editedTeam.players[0].number, 9999);
    assert.equal(preservedMatch.home_team, 'Tim Foto Diperbarui');
    assert.equal(preservedMatch.home_score, 2);
    assert.equal(preservedMatch.status, 'Selesai');
    assert.equal(preservedMatch.scorers.home[0].name, 'Pemain Setelah Edit');
    assert.equal(preservedMatch.cards.home[0].name, 'Pemain Setelah Edit');
    assert.equal(preservedMatch.man_of_match.name, 'Pemain Setelah Edit');
    const nextScorerMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-10-31',
        home_team: 'Tim Foto Diperbarui',
        away_team: 'Tim Lawan 2',
        home_score: 1,
        away_score: 0,
        status: 'Selesai',
        phase: 'knockout',
        scorers: {
          home: [{ player_id: editedTeam.players[0].id, goals: 1 }],
          away: []
        }
      })
    });
    const leagueScorerMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-10-31',
        home_team: 'Tim Foto Diperbarui',
        away_team: 'Tim Lawan Liga',
        home_score: 1,
        away_score: 0,
        status: 'Selesai',
        phase: 'league',
        scorers: {
          home: [{ player_id: editedTeam.players[0].id, goals: 1 }],
          away: []
        }
      })
    });
    const updatedLeaderboard = await request(`/api/public/events/${rosterEvent.id}`);
    assert.deepEqual(updatedLeaderboard.leaderboard.Open.map(row => [row.name, row.goals]), [['Pemain Setelah Edit', 2]]);
    assert.equal(updatedLeaderboard.leaderboard.Open[0].photo, editedTeam.players[0].photo);
    assert.equal(updatedLeaderboard.matches.find(match => match.id === nextScorerMatch.id).scorers.home[0].name, 'Pemain Setelah Edit');
    assert.equal(updatedLeaderboard.matches.find(match => match.id === leagueScorerMatch.id).phase, 'league');
    const manualMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-11-01',
        home_team: 'Tim Foto Diperbarui',
        away_team: 'Tim Lawan Manual 1',
        home_score: 1,
        away_score: 0,
        status: 'Selesai',
        phase: 'knockout',
        scorers: {
          home: [{ player_name: 'Pemain Gol Manual', jersey_number: 18, goals: 1 }],
          away: []
        },
        cards: {
          home: [{ player_name: 'Pemain Gol Manual', jersey_number: 18, type: 'yellow' }],
          away: [{ player_name: 'Pemain Kartu Manual', type: 'red' }]
        }
      })
    });
    const manualFollowupMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-11-02',
        home_team: 'Tim Foto Diperbarui',
        away_team: 'Tim Lawan Manual 2',
        home_score: 1,
        away_score: 0,
        status: 'Selesai',
        phase: 'knockout',
        scorers: {
          home: [{ player_name: 'Pemain Gol Manual', jersey_number: 18, goals: 1 }],
          away: []
        }
      })
    });
    const manualLeaderboard = await request(`/api/public/events/${rosterEvent.id}`);
    const manualScorerRow = manualLeaderboard.leaderboard.Open.find(row => row.name === 'Pemain Gol Manual');
    assert.equal(manualScorerRow.goals, 2);
    assert.equal(manualScorerRow.team, 'Tim Foto Diperbarui');
    const manualTeam = manualLeaderboard.participants.find(team => team.name === manualScorerRow.team);
    assert.equal(manualScorerRow.team_logo, manualTeam.logo);
    assert.equal(manualLeaderboard.matches.find(match => match.id === manualMatch.id).scorers.home[0].number, 18);
    assert.equal(manualLeaderboard.matches.find(match => match.id === manualMatch.id).cards.away[0].type, 'red');
    assert.equal(manualLeaderboard.matches.find(match => match.id === manualFollowupMatch.id).scorers.home[0].name, 'Pemain Gol Manual');
    const testDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    const manualMatchTeam = testDb.prepare('SELECT home_event_team_id,home_logo,home_team FROM matches WHERE id=?').get(manualMatch.id);
    const manualFollowupTeam = testDb.prepare('SELECT home_event_team_id,home_logo,home_team FROM matches WHERE id=?').get(manualFollowupMatch.id);
    try {
      assert.ok(manualMatchTeam.home_event_team_id);
      assert.ok(manualFollowupTeam.home_event_team_id);
      testDb.prepare('UPDATE matches SET home_event_team_id=NULL,home_logo=?,home_team=? WHERE id=?')
        .run('a-logo.webp', 'Tim Foto Diperbarui', manualMatch.id);
      testDb.prepare('UPDATE matches SET home_event_team_id=NULL,home_logo=?,home_team=? WHERE id=?')
        .run('z-logo.webp', 'tim foto diperbarui', manualFollowupMatch.id);
      const leaderboardWithoutTeamLink = await request(`/api/public/events/${rosterEvent.id}`);
      const fallbackRows = leaderboardWithoutTeamLink.leaderboard.Open.filter(row => row.name === 'Pemain Gol Manual');
      assert.equal(fallbackRows.length, 1);
      const fallbackScorerRow = fallbackRows[0];
      assert.equal(fallbackScorerRow.goals, 2);
      assert.equal(fallbackScorerRow.team.toLocaleLowerCase('id-ID'), 'tim foto diperbarui');
      assert.equal(fallbackScorerRow.team_logo, 'z-logo.webp');
    } finally {
      if (manualMatchTeam) {
        testDb.prepare('UPDATE matches SET home_event_team_id=?,home_logo=?,home_team=? WHERE id=?').run(
          manualMatchTeam.home_event_team_id, manualMatchTeam.home_logo,
          manualMatchTeam.home_team, manualMatch.id
        );
      }
      if (manualFollowupTeam) {
        testDb.prepare('UPDATE matches SET home_event_team_id=?,home_logo=?,home_team=? WHERE id=?').run(
          manualFollowupTeam.home_event_team_id, manualFollowupTeam.home_logo,
          manualFollowupTeam.home_team, manualFollowupMatch.id
        );
      }
      testDb.close();
    }
    const ownGoalPayload = {
      event_id: rosterEvent.id,
      event_category: 'Open',
      match_date: '2026-11-03',
      home_team: 'Tim Foto Diperbarui',
      away_team: 'Tim Lawan Own Goal',
      home_score: 1,
      away_score: 0,
      status: 'Selesai',
      phase: 'knockout',
      scorers: {
        home: [{ player_name: 'Pemain Gol Bunuh Diri', jersey_number: 5, goals: 1, own_goal: true }],
        away: []
      }
    };
    const invalidOwnGoalScore = await fetch(`${baseUrl}/api/admin/matches`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify(ownGoalPayload)
    });
    assert.equal(invalidOwnGoalScore.status, 400);
    ownGoalPayload.home_score = 0;
    ownGoalPayload.away_score = 1;
    const ownGoalMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify(ownGoalPayload)
    });
    const ownGoalEvent = await request(`/api/public/events/${rosterEvent.id}`);
    const ownGoalMatchData = ownGoalEvent.matches.find(match => match.id === ownGoalMatch.id);
    assert.equal(ownGoalMatchData.scorers.home[0].own_goal, true);
    assert.equal(ownGoalMatchData.home_score, 0);
    assert.equal(ownGoalMatchData.away_score, 1);
    assert.equal(ownGoalEvent.leaderboard.Open.some(row => row.name === 'Pemain Gol Bunuh Diri'), false);
    assert.ok(manualTeam.logo);
    const manualLogoMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-11-04',
        home_team: 'Tim Manual Berlogo',
        away_team: 'Lawan Manual Satu',
        status: 'Terjadwal',
        phase: 'other'
      })
    });
    const logoDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    try {
      logoDb.prepare('UPDATE matches SET home_logo=? WHERE id=?').run(manualTeam.logo, manualLogoMatch.id);
    } finally {
      logoDb.close();
    }
    const reusedLogoMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-11-05',
        home_team: 'Tim Manual Berlogo',
        away_team: 'Lawan Manual Dua',
        status: 'Terjadwal',
        phase: 'other'
      })
    });
    const reusedLogoEvent = await request(`/api/public/events/${rosterEvent.id}`);
    assert.equal(
      reusedLogoEvent.matches.find(match => match.id === reusedLogoMatch.id).home_logo,
      manualTeam.logo
    );
    const matchReportResponse = await fetch(`${baseUrl}/api/admin/matches/cards/export`, {
      headers: { Cookie: cookie }
    });
    assert.equal(matchReportResponse.status, 200);
    const matchReport = new ExcelJS.Workbook();
    await matchReport.xlsx.load(await matchReportResponse.arrayBuffer());
    const dailyReport = matchReport.getWorksheet('2026-11-01');
    assert.ok(dailyReport);
    const reportRows = dailyReport.getSheetValues().flat().filter(value => typeof value === 'string');
    assert.ok(reportRows.includes('Pemain Kartu Manual'));
    assert.ok(reportRows.includes('Kuning'));
    assert.ok(reportRows.includes('Merah'));
    const adminRosterData = await request('/api/admin/data');
    const approvedRegistration = adminRosterData.participant_registrations.find(item =>
      item.id === rosterRegistration.registration_id
    );
    assert.ok(approvedRegistration.roster.staff[0].id);
    await request(`/api/admin/participant-registrations/${rosterRegistration.registration_id}/roster`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: 'Tim Admin Kelola',
        event_category: 'Open',
        players: [
          { id: approvedRegistration.roster.players[0].id, name: 'Pemain Setelah Edit', number: 9999, position: 'Anchor' },
          { name: 'Pemain Tambahan', number: 12, position: 'Pivot' }
        ],
        staff: [{
          id: approvedRegistration.roster.staff[0].id,
          name: approvedRegistration.roster.staff[0].name,
          role: approvedRegistration.roster.staff[0].role,
          position: approvedRegistration.roster.staff[0].position
        }]
      })
    });
    const managedRoster = await request(`/api/public/events/${rosterEvent.id}`);
    assert.equal(managedRoster.participants[0].name, 'Tim Admin Kelola');
    assert.deepEqual(managedRoster.participants[0].players.map(player => player.name), [
      'Pemain Setelah Edit', 'Pemain Tambahan'
    ]);
    assert.equal(managedRoster.participants[0].staff.length, 1);
    const managedRosterData = await request('/api/admin/data');
    const managedTeam = managedRosterData.event_teams.find(team => team.id === approvedRegistration.event_team_id);
    assert.ok(managedTeam);
    assert.ok(managedTeam.staff[0].id);

    const duplicateTeamDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    const duplicateTeamId = Number(duplicateTeamDb.prepare(`INSERT INTO event_teams(
      event_id,team_name,logo_name,event_category,sort_order
    ) VALUES(?,?,?,?,?)`).run(
      rosterEvent.id, managedTeam.team_name, managedTeam.logo_name, managedTeam.event_category, 100
    ).lastInsertRowid);
    duplicateTeamDb.close();
    const duplicateRosterUpdate = await request(`/api/admin/event-teams/${duplicateTeamId}/roster`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: managedTeam.team_name,
        event_category: managedTeam.event_category,
        players: [{ name: 'Pemain Tim Duplikat', number: 7, position: 'Pivot' }],
        staff: []
      })
    });
    assert.equal(duplicateRosterUpdate.ok, true);
    let updatedParticipants = (await request('/api/admin/data')).event_teams;
    assert.deepEqual(updatedParticipants.find(team => team.id === duplicateTeamId).players.map(player => player.name), [
      'Pemain Tim Duplikat'
    ]);
    assert.deepEqual(updatedParticipants.find(team => team.id === managedTeam.id).players.map(player => player.name), [
      'Pemain Setelah Edit', 'Pemain Tambahan'
    ]);
    const managedDuplicateNameMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-11-03',
        home_team: managedTeam.team_name,
        away_team: 'Lawan Tim Terdaftar',
        home_event_team_id: managedTeam.id,
        away_event_team_id: null
      })
    });
    const selectedDuplicateNameMatch = await request('/api/admin/matches', {
      method: 'POST',
      body: JSON.stringify({
        event_id: rosterEvent.id,
        event_category: 'Open',
        match_date: '2026-11-04',
        home_team: managedTeam.team_name,
        away_team: 'Lawan Tim Kedua',
        home_event_team_id: duplicateTeamId,
        away_event_team_id: null
      })
    });
    const ambiguousMatchDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    const ambiguousMatchId = Number(ambiguousMatchDb.prepare(`INSERT INTO matches(
      event_id,match_date,home_team,away_team,event_category
    ) VALUES(?,?,?,?,?)`).run(
      rosterEvent.id, '2026-11-05', managedTeam.team_name, 'Lawan Jadwal Lama', 'Open'
    ).lastInsertRowid);
    ambiguousMatchDb.close();
    const renamedDuplicateTeam = await request(`/api/admin/event-teams/${duplicateTeamId}/roster`, {
      method: 'PUT',
      body: JSON.stringify({
        team_name: 'Tim Baru',
        event_category: 'Open',
        players: [{ name: 'Pemain Tim Duplikat', number: 7, position: 'Pivot' }],
        staff: []
      })
    });
    assert.match(renamedDuplicateTeam.warning, /jadwal lama dengan nama tim yang sama/);
    const renamedMatchData = await request('/api/admin/data');
    assert.equal(renamedMatchData.matches.find(match => match.id === managedDuplicateNameMatch.id).home_team, managedTeam.team_name);
    assert.equal(renamedMatchData.matches.find(match => match.id === managedDuplicateNameMatch.id).home_event_team_id, managedTeam.id);
    assert.equal(renamedMatchData.matches.find(match => match.id === selectedDuplicateNameMatch.id).home_team, 'Tim Baru');
    assert.equal(renamedMatchData.matches.find(match => match.id === selectedDuplicateNameMatch.id).home_event_team_id, duplicateTeamId);
    assert.equal(renamedMatchData.matches.find(match => match.id === ambiguousMatchId).home_team, managedTeam.team_name);
    assert.equal(renamedMatchData.matches.find(match => match.id === ambiguousMatchId).home_event_team_id, null);
    await request(`/api/admin/event-teams/${duplicateTeamId}`, { method: 'DELETE' });
    updatedParticipants = (await request('/api/admin/data')).event_teams;
    assert.ok(updatedParticipants.some(team => team.id === managedTeam.id));
    assert.ok(!updatedParticipants.some(team => team.id === duplicateTeamId));
    assert.equal(
      (await request('/api/admin/data')).participant_registrations.find(item => item.id === rosterRegistration.registration_id).event_team_id,
      managedTeam.id
    );
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
