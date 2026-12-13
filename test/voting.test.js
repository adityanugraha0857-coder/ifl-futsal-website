'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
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

test('admin can add voting points manually to a registered voter account', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifl-voting-admin-points-test-'));
  const port = await unusedPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-only-session-secret-with-more-than-32-characters'
    },
    stdio: 'inherit'
  });

  async function waitUntilReady() {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null && child.exitCode !== undefined) throw new Error('Test server exited unexpectedly.');
      try {
        const response = await fetch(`${baseUrl}/api/voting/catalog`);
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
        ...(options.body && !Buffer.isBuffer(options.body) ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(options.method && options.method !== 'GET' ? { Origin: baseUrl } : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json();
    return {
      response,
      payload,
      cookie: response.headers.get('set-cookie')?.split(';', 1)[0] || cookie
    };
  }

  try {
    await waitUntilReady();
    const fixtureDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    fixtureDb.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)')
      .run('manual-points-admin', bcrypt.hashSync('manual-points-admin-secret-123', 4));
    fixtureDb.close();

    const voter = await request('/api/voting/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Manual Point User',
        email: 'manual-points@example.test',
        whatsapp: '081234567890',
        password: 'manual-points-password-123'
      })
    });
    assert.equal(voter.response.status, 201);
    const voterCookie = voter.cookie;

    const adminLogin = await request('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'manual-points-admin', password: 'manual-points-admin-secret-123' })
    });
    assert.equal(adminLogin.response.status, 200);

    const manualCredit = await request('/api/admin/voting/points', {
      method: 'POST',
      body: JSON.stringify({ voter_id: voter.payload.voter.id, delta_points: 25, description: 'Bonus admin' })
    }, adminLogin.cookie);
    assert.equal(manualCredit.response.status, 200);
    assert.equal(manualCredit.payload.delta_points, 25);

    const account = await request('/api/voting/account', {}, voterCookie);
    assert.equal(account.payload.balance, 25);
    assert.equal(account.payload.history[0].delta_points, 25);
    assert.equal(account.payload.history[0].description, 'Bonus admin');
  } finally {
    child.kill('SIGTERM');
    await once(child, 'exit');
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('voting vouchers are manually verified and voters can choose vote quantities', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifl-voting-test-'));
  const port = await unusedPort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-only-session-secret-with-more-than-32-characters'
    },
    stdio: 'inherit'
  });

  async function waitUntilReady() {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null && child.exitCode !== undefined) throw new Error('Test server exited unexpectedly.');
      try {
        const response = await fetch(`${baseUrl}/api/voting/catalog`);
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
        ...(options.body && !Buffer.isBuffer(options.body) ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(options.method && options.method !== 'GET' ? { Origin: baseUrl } : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json();
    return {
      response,
      payload,
      cookie: response.headers.get('set-cookie')?.split(';', 1)[0] || cookie
    };
  }

  try {
    await waitUntilReady();
    const votingPage = await fetch(`${baseUrl}/voting`);
    assert.equal(votingPage.status, 200);
    const votingHtml = await votingPage.text();
    assert.match(votingHtml, /PLAYER SPOTLIGHT/);
    assert.match(votingHtml, /href="\/leaderboard">LEADERBOARD/);
    assert.doesNotMatch(votingHtml, /id="publicLeaderboard"|id="votingLeaderboard"/);
    const leaderboardPage = await fetch(`${baseUrl}/leaderboard`);
    assert.equal(leaderboardPage.status, 200);
    const leaderboardHtml = await leaderboardPage.text();
    assert.match(leaderboardHtml, /Leaderboard Vote/);
    assert.match(leaderboardHtml, /id="categoryTabs"/);
    assert.match(leaderboardHtml, /id="boardContent"/);
    const homePage = await fetch(`${baseUrl}/`);
    assert.doesNotMatch(await homePage.text(), /href="\/leaderboard">Leaderboard<\/a>/);
    const unauthorizedAccount = await request('/api/voting/account');
    assert.equal(unauthorizedAccount.response.status, 401);
    const unauthenticatedSession = await request('/api/voting/session');
    assert.equal(unauthenticatedSession.payload.authenticated, false);
    assert.equal(unauthenticatedSession.response.headers.get('cache-control'), 'no-store');
    const fixtureDb = new Database(path.join(dataDir, 'ifl-events.sqlite'));
    fixtureDb.prepare('INSERT INTO admins(username,password_hash) VALUES(?,?)')
      .run('voting-admin', bcrypt.hashSync('voting-admin-password-123', 4));
    const eventId = Number(fixtureDb.prepare(`INSERT INTO events(title,start_date,categories)
      VALUES(?,?,?)`).run('IFL Voting Cup', '2026-11-16', JSON.stringify(['U-18', 'Umum'])).lastInsertRowid);
    const eventTeamId = Number(fixtureDb.prepare(`INSERT INTO event_teams(event_id,team_name,logo_name,event_category)
      VALUES(?,?,?,?)`).run(eventId, 'Proton FC', 'proton.png', 'U-18').lastInsertRowid);
    const submissionId = Number(fixtureDb.prepare(`INSERT INTO team_roster_submissions(event_team_id,status)
      VALUES(?,'approved')`).run(eventTeamId).lastInsertRowid);
    const playerId = Number(fixtureDb.prepare(`INSERT INTO team_roster_players(submission_id,player_name,jersey_number)
      VALUES(?,?,?)`).run(submissionId, 'Pemain Voting', 10).lastInsertRowid);
    fixtureDb.close();

    const unauthorizedAdmin = await request('/api/admin/voting');
    assert.equal(unauthorizedAdmin.response.status, 401);
    const adminLogin = await request('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'voting-admin', password: 'voting-admin-password-123' })
    });
    assert.equal(adminLogin.response.status, 200);
    const qrisImage = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const saveQris = await request('/api/admin/voting/qris', {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: qrisImage
    }, adminLogin.cookie);
    assert.equal(saveQris.response.status, 200);
    const openVoting = await request('/api/admin/voting/categories', {
      method: 'PUT',
      body: JSON.stringify({ event_id: eventId, event_category: 'U-18', is_open: true })
    }, adminLogin.cookie);
    assert.equal(openVoting.response.status, 200);

    const registration = await request('/api/voting/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Supporter IFL',
        email: 'supporter@example.test',
        whatsapp: '+62 812-3456-7890',
        password: 'supporter-password-123'
      })
    });
    assert.equal(registration.response.status, 201);
    const voterCookie = registration.cookie;
    const authenticatedSession = await request('/api/voting/session', {}, voterCookie);
    assert.equal(authenticatedSession.payload.authenticated, true);
    assert.equal(authenticatedSession.payload.voter.email, 'supporter@example.test');
    const catalog = await request('/api/voting/catalog');
    assert.equal(catalog.payload.vouchers[0].points, 10);
    assert.equal(catalog.payload.points_per_vote, 1);
    const category = await request(`/api/voting/category?event_id=${eventId}&event_category=U-18`);
    assert.equal(category.payload.is_open, true);
    assert.equal(category.payload.players[0].id, playerId);
    const separateCategory = await request(`/api/voting/category?event_id=${eventId}&event_category=Umum`);
    assert.equal(separateCategory.payload.is_open, false);
    assert.equal(separateCategory.payload.players.length, 0);

    const payment = await request('/api/voting/payments', {
      method: 'POST',
      body: JSON.stringify({ amount: 10000 })
    }, voterCookie);
    assert.equal(payment.response.status, 201);
    const beforeApproval = await request('/api/voting/account', {}, voterCookie);
    assert.equal(beforeApproval.payload.balance, 0);
    const proof = await request(`/api/voting/payments/${payment.payload.payment_id}/proof`, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      body: qrisImage
    }, voterCookie);
    assert.equal(proof.response.status, 200);
    const adminProof = await fetch(`${baseUrl}/api/voting/payments/${payment.payload.payment_id}/proof`, {
      headers: { Cookie: adminLogin.cookie }
    });
    assert.equal(adminProof.status, 200);

    const approval = await request(`/api/admin/voting/payments/${payment.payload.payment_id}/review`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'approved' })
    }, adminLogin.cookie);
    assert.equal(approval.response.status, 200);
    const duplicateApproval = await request(`/api/admin/voting/payments/${payment.payload.payment_id}/review`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'approved' })
    }, adminLogin.cookie);
    assert.equal(duplicateApproval.response.status, 409);

    const invalidVoteQuantity = await request('/api/voting/votes', {
      method: 'POST',
      body: JSON.stringify({ event_id: eventId, event_category: 'U-18', player_id: playerId, vote_count: 0 })
    }, voterCookie);
    assert.equal(invalidVoteQuantity.response.status, 400);
    const excessiveVoteQuantity = await request('/api/voting/votes', {
      method: 'POST',
      body: JSON.stringify({ event_id: eventId, event_category: 'U-18', player_id: playerId, vote_count: 11 })
    }, voterCookie);
    assert.equal(excessiveVoteQuantity.response.status, 409);

    const batchVote = await request('/api/voting/votes', {
      method: 'POST',
      body: JSON.stringify({ event_id: eventId, event_category: 'U-18', player_id: playerId, vote_count: 2 })
    }, voterCookie);
    assert.equal(batchVote.response.status, 200);
    assert.equal(batchVote.payload.vote_count, 2);
    assert.equal(batchVote.payload.balance, 8);
    const leaderboardAfterBatch = await request(`/api/voting/category?event_id=${eventId}&event_category=U-18`);
    assert.equal(leaderboardAfterBatch.payload.leaderboard[0].points, 2);

    for (let count = 0; count < 8; count++) {
      const vote = await request('/api/voting/votes', {
        method: 'POST',
        body: JSON.stringify({ event_id: eventId, event_category: 'U-18', player_id: playerId })
      }, voterCookie);
      assert.equal(vote.response.status, 200);
      assert.equal(vote.payload.vote_count, 1);
      assert.equal(vote.payload.balance, 7 - count);
    }
    const exhaustedVote = await request('/api/voting/votes', {
      method: 'POST',
      body: JSON.stringify({ event_id: eventId, event_category: 'U-18', player_id: playerId })
    }, voterCookie);
    assert.equal(exhaustedVote.response.status, 409);
    const afterVotes = await request('/api/voting/category?event_id=' + eventId + '&event_category=U-18');
    assert.equal(afterVotes.payload.leaderboard[0].points, 10);
    const account = await request('/api/voting/account', {}, voterCookie);
    assert.equal(account.payload.balance, 0);
    const voteHistory = account.payload.history.filter(row => row.delta_points < 0);
    assert.equal(voteHistory.length, 9);
    assert.equal(voteHistory.reduce((total, row) => total + row.delta_points, 0), -10);
    const adminDashboard = await request('/api/admin/voting', {}, adminLogin.cookie);
    assert.equal(adminDashboard.payload.stats.votes, 10);
    assert.equal(adminDashboard.payload.recent_votes.length, 10);
    const logout = await request('/api/voting/logout', { method: 'POST' }, voterCookie);
    assert.equal(logout.response.status, 200);
    const loggedOutSession = await request('/api/voting/session', {}, logout.cookie);
    assert.equal(loggedOutSession.payload.authenticated, false);
  } finally {
    child.kill('SIGTERM');
    await once(child, 'exit');
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
