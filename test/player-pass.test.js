'use strict';

const assert = require('node:assert/strict');
const bcrypt=require('bcryptjs');
const Database = require('better-sqlite3');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root=path.join(__dirname,'..');

async function unusedPort() {
  const server=net.createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {port}=server.address();
  await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  return port;
}

test('issues private member cards without storing entry scan history',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'ifl-player-pass-test-'));
  const legacyDb=new Database(path.join(dataDir,'ifl-events.sqlite'));
  legacyDb.exec(`CREATE TABLE ifl_access_logs(
    id INTEGER PRIMARY KEY,event_id INTEGER,event_title TEXT,member_id INTEGER,
    gate_user_id INTEGER,result TEXT,reason TEXT,scanned_at TEXT
  );
  INSERT INTO ifl_access_logs VALUES(1,NULL,'Old event',NULL,NULL,'granted','Old scan','2026-01-01');`);
  legacyDb.close();
  const port=await unusedPort();
  const child=spawn(process.execPath,['server.js'],{
    cwd:root,
    env:{
      ...process.env,
      PORT:String(port),
      DATA_DIR:dataDir,
      NODE_ENV:'test',
      LINK_REGISTRATION_ENABLED:'true',
      SESSION_SECRET:'test-only-player-pass-secret-long-enough',
      ADMIN_USERNAME:'pass-test-admin',
      ADMIN_PASSWORD:'pass-test-password-2026'
    },
    stdio:['ignore','pipe','pipe']
  });
  let logs='';
  child.stdout.on('data',chunk=>{logs+=chunk.toString();});
  child.stderr.on('data',chunk=>{logs+=chunk.toString();});
  child.on('error',error=>{logs+=`${error.message}\n`;});
  t.after(async()=>{
    if(child.exitCode===null) {
      child.kill();
      await once(child,'exit').catch(()=>{});
    }
    fs.rmSync(dataDir,{recursive:true,force:true});
  });
  const baseUrl=`http://127.0.0.1:${port}`;
  let adminCookie='';

  async function waitUntilReady() {
    const deadline=Date.now()+45000;
    let lastStatus='no response';
    while(Date.now()<deadline) {
      if(child.exitCode!==null&&child.exitCode!==undefined) throw new Error(`Test server exited unexpectedly:\n${logs}`);
      try {
        const response=await fetch(`${baseUrl}/api/session`);
        lastStatus=`HTTP ${response.status}`;
        if(response.ok) return;
      } catch {}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw new Error(`Test server failed to start (${lastStatus}, pid ${child.pid}, exit ${child.exitCode}):\n${logs}`);
  }
  async function request(url,options={},cookie=adminCookie) {
    const response=await fetch(`${baseUrl}${url}`,{
      ...options,
      headers:{
        ...(options.body&&typeof options.body==='string'?{'Content-Type':'application/json'}:{}),
        ...(cookie?{Cookie:cookie}:{}),
        ...(options.method&&options.method!=='GET'?{Origin:baseUrl}:{}),
        ...(options.headers||{})
      }
    });
    const payload=await response.json().catch(()=>({}));
    const setCookie=response.headers.get('set-cookie');
    if(setCookie?.startsWith('ifl.sid=')) adminCookie=setCookie.split(';',1)[0];
    return {response,payload};
  }
  async function adminLogin() {
    const result=await request('/api/login',{
      method:'POST',
      body:JSON.stringify({username:'pass-test-admin',password:'pass-test-password-2026'})
    });
    assert.equal(result.response.status,200);
  }
  await waitUntilReady();
  await adminLogin();
  assert.equal((await request('/api/team/pass-cards', {}, '')).response.status,401);
  const seedDb=new Database(path.join(dataDir,'ifl-events.sqlite'));
  const team=seedDb.prepare(`INSERT INTO team_accounts(username,password_hash,team_name)
    VALUES(?,?,?)`).run('existing-team',bcrypt.hashSync('existing-team-password',4),'Existing FC');
  seedDb.prepare(`INSERT INTO team_account_players(
    team_account_id,player_name,jersey_number,position,birth_date,verified
  ) VALUES(?,?,?,?,?,1)`).run(Number(team.lastInsertRowid),'Roster Player',10,'Pivot','2000-01-02');
  seedDb.prepare(`INSERT INTO team_account_players(
    team_account_id,player_name,jersey_number,position,birth_date,verified
  ) VALUES(?,?,?,?,?,1)`).run(Number(team.lastInsertRowid),'Roster Player',11,'Pivot','2001-02-03');
  const rosterCoach=seedDb.prepare(`INSERT INTO team_account_staff(team_account_id,staff_name,role,position)
    VALUES(?,?,?,?)`).run(Number(team.lastInsertRowid),'Roster Coach','Pelatih','Head Coach');
  const eventIds=['U-16','Senior'].map((category,index)=>{
    const event=seedDb.prepare(`INSERT INTO events(title,start_date,categories)
      VALUES(?,?,?)`).run(`Pass Test Event ${index+1}`,'2026-11-08',JSON.stringify([category]));
    const eventId=Number(event.lastInsertRowid);
    const eventTeam=seedDb.prepare(`INSERT INTO event_teams(
      event_id,team_name,logo_name,event_category,team_account_id
    ) VALUES(?,?,?,?,?)`).run(eventId,'Existing FC','test-logo.jpg',category,Number(team.lastInsertRowid));
    const submission=seedDb.prepare(`INSERT INTO team_roster_submissions(
      event_team_id,status,reviewed_at
    ) VALUES(?,'approved',CURRENT_TIMESTAMP)`).run(Number(eventTeam.lastInsertRowid));
    seedDb.prepare(`INSERT INTO team_roster_players(
      submission_id,player_name,jersey_number,position
    ) VALUES(?,?,?,?)`).run(Number(submission.lastInsertRowid),'Roster Player',10,'Pivot');
    seedDb.prepare(`INSERT INTO team_roster_staff(
      submission_id,team_account_staff_id,staff_name,role,position
    ) VALUES(?,?,?,?,?)`).run(
      Number(submission.lastInsertRowid),Number(rosterCoach.lastInsertRowid),
      'Roster Coach','Pelatih','Head Coach'
    );
    return eventId;
  });
  const pendingEvent=seedDb.prepare(`INSERT INTO events(title,start_date,categories)
    VALUES(?,?,?)`).run('Pass Test Pending Event','2026-11-15',JSON.stringify(['U-18']));
  const pendingRegistration=seedDb.prepare(`INSERT INTO participant_registrations(
    event_id,team_account_id,team_name,logo_name,event_category,roster_required,status
  ) VALUES(?,?,?,?,?,1,'pending')`).run(
    Number(pendingEvent.lastInsertRowid),Number(team.lastInsertRowid),
    'Existing FC','test-logo.jpg','U-18'
  );
  seedDb.prepare(`INSERT INTO participant_roster_intakes(registration_id,players_json,staff_json)
    VALUES(?,?,?)`).run(
    Number(pendingRegistration.lastInsertRowid),
    JSON.stringify([{name:'Roster Player',number:10}]),
    JSON.stringify([])
  );
  const legacyEvent=seedDb.prepare(`INSERT INTO events(title,start_date,categories)
    VALUES(?,?,?)`).run('Pass Test Legacy Event','2026-11-22',JSON.stringify(['Community']));
  const legacyTeam=seedDb.prepare(`INSERT INTO event_teams(
    event_id,team_name,logo_name,event_category
  ) VALUES(?,?,?,?)`).run(Number(legacyEvent.lastInsertRowid),'Existing FC','test-logo.jpg','Community');
  const legacySubmission=seedDb.prepare(`INSERT INTO team_roster_submissions(
    event_team_id,status,reviewed_at
  ) VALUES(?,'approved',CURRENT_TIMESTAMP)`).run(Number(legacyTeam.lastInsertRowid));
  seedDb.prepare(`INSERT INTO team_roster_players(
    submission_id,player_name,jersey_number,position
  ) VALUES(?,?,?,?)`).run(Number(legacySubmission.lastInsertRowid),'Roster Player',10,'Pivot');
  seedDb.close();
  const memberResult=await request('/api/admin/pass/members',{
    method:'POST',
    body:JSON.stringify({
      member_name:'Tester Anggota',member_type:'player',team_name:'Tim Test',
      jersey_number:8,position:'Pivot'
    })
  });
  assert.equal(memberResult.response.status,201,memberResult.payload.error);
  const memberId=memberResult.payload.id;
  assert.deepEqual(memberResult.payload.participant_account,{
    username:'tester.anggota',password:'12345678'
  });
  assert.ok(memberResult.payload.card_url,'manual member should receive an automatic card');
  const cardResult=await request(`/api/admin/pass/members/${memberId}/card`,{
    method:'POST',body:'{}'
  });
  assert.equal(cardResult.response.status,200,cardResult.payload.error);
  const cardUrl=new URL(cardResult.payload.card_url,baseUrl);
  let token=cardUrl.searchParams.get('token');
  assert.match(token,/^[A-Za-z0-9_-]{43}$/);
  const card=await request(`/api/pass/card/${token}`);
  assert.equal(card.response.status,200,card.payload.error);
  assert.equal(card.payload.member.member_name,'Tester Anggota');
  assert.equal(card.payload.member.position,'Pivot');
  assert.equal(card.payload.member.jersey_number,8);
  assert.match(card.payload.qr,/^data:image\/png;base64,/);

  const rotated=await request(`/api/admin/pass/members/${memberId}/card`,{
    method:'POST',body:'{}'
  });
  assert.equal(rotated.response.status,200,rotated.payload.error);
  const oldCard=await request(`/api/pass/card/${token}`);
  assert.equal(oldCard.response.status,404);
  token=new URL(rotated.payload.card_url,baseUrl).searchParams.get('token');
  const currentCard=await request(`/api/pass/card/${token}`);
  assert.equal(currentCard.response.status,200,currentCard.payload.error);
  assert.equal(currentCard.payload.member.photo_url,null);
  const cardPage=await fetch(`${baseUrl}/player-pass?token=${token}`);
  assert.equal(cardPage.headers.get('referrer-policy'),'no-referrer');
  assert.match(cardPage.headers.get('cache-control'),/no-store/);
  const cardPageHtml=await cardPage.text();
  assert.doesNotMatch(cardPageHtml,/id="downloadCard"|downloadSelectedPassCards/);

  const adminData=await request('/api/admin/pass');
  assert.equal(adminData.response.status,200,adminData.payload.error);
  assert.equal(JSON.stringify(adminData.payload).includes(token),false,'raw QR token must not be stored in admin member data');
  assert.ok(adminData.payload.members.some(member=>member.member_name==='Roster Player'&&member.source_type==='team_player'));
  assert.ok(adminData.payload.members.some(member=>member.member_name==='Roster Coach'&&member.source_type==='team_staff'));
  assert.ok(adminData.payload.members.some(member=>member.member_name==='Roster Player'&&member.card_enabled===1));
  assert.ok(adminData.payload.members.some(member=>member.member_name==='Roster Coach'&&member.card_enabled===1));
  assert.equal(adminData.payload.new_accounts.find(account=>account.member_name==='Roster Player').password,'2000-01-02');
  assert.equal(adminData.payload.new_accounts.find(account=>account.member_name==='Roster Coach').password,'12345678');
  const directory=await request('/api/pass/directory');
  assert.equal(directory.response.status,200,directory.payload.error);
  assert.ok(directory.payload.teams.length>0);
  assert.ok(directory.payload.teams.some(team =>
    team.members.some(member=>member.member_name==='Tester Anggota'&&member.card_url.startsWith('/player-pass?token='))
  ));
  const rosterPlayerAccounts=adminData.payload.members.filter(member=>
    member.member_name==='Roster Player'&&member.source_type==='team_player'
  );
  assert.deepEqual(rosterPlayerAccounts.map(member=>member.account_username).sort(),[
    'roster.player'
  ]);
  const categorizedPlayer=rosterPlayerAccounts.find(member=>member.jersey_number===10);
  const categorizedCard=await request(`/api/admin/pass/members/${categorizedPlayer.id}/card`,{
    method:'POST',body:'{}'
  });
  const categorizedToken=new URL(categorizedCard.payload.card_url,baseUrl).searchParams.get('token');
  const categorizedPass=await request(`/api/pass/card/${categorizedToken}`);
  assert.deepEqual(categorizedPass.payload.member.categories,['U-16','Senior','Community']);
  const rosterLogin=await request('/api/participant/login',{
    method:'POST',
    body:JSON.stringify({username:'roster.player',password:'2000-01-02'})
  });
  assert.equal(rosterLogin.response.status,200,rosterLogin.payload.error);
  await request('/api/participant/logout',{method:'POST',body:'{}'});
  await adminLogin();
  const adminDataAgain=await request('/api/admin/pass');
  assert.equal(adminDataAgain.payload.members.filter(member=>member.source_type==='team_player').length,1);
  assert.deepEqual(adminDataAgain.payload.new_accounts,[]);
  const legacyAccountDb=new Database(path.join(dataDir,'ifl-events.sqlite'));
  legacyAccountDb.prepare(`UPDATE ifl_participant_accounts SET username=?
    WHERE member_id=?`).run('tim.test.tester.anggota',memberId);
  legacyAccountDb.prepare(`DELETE FROM ifl_app_migrations
    WHERE migration_key='participant-usernames-use-member-name'`).run();
  legacyAccountDb.close();
  const renamedLegacyAccounts=await request('/api/admin/pass');
  assert.equal(renamedLegacyAccounts.payload.members.find(member=>member.id===memberId).account_username,'tester.anggota');

  const participantLogin=await request('/api/participant/login',{
    method:'POST',
    body:JSON.stringify({username:'tester.anggota',password:'12345678'})
  });
  assert.equal(participantLogin.response.status,200,participantLogin.payload.error);
  const participantMe=await request('/api/participant/me');
  assert.equal(participantMe.response.status,200,participantMe.payload.error);
  assert.equal(participantMe.payload.account.member_name,'Tester Anggota');
  const participantCard=await request('/api/participant/card',{method:'POST',body:'{}'});
  assert.equal(participantCard.response.status,200,participantCard.payload.error);
  token=new URL(participantCard.payload.card_url,baseUrl).searchParams.get('token');
  const participantCardAgain=await request('/api/participant/card',{method:'POST',body:'{}'});
  assert.equal(participantCardAgain.payload.card_url,participantCard.payload.card_url);
  assert.equal((await request(`/api/pass/card/${token}`)).response.status,200);
  const updateParticipantAccount=await request('/api/participant/account',{
    method:'PUT',
    body:JSON.stringify({
      current_password:'12345678',username:'tester.member',new_password:'participant-new-password'
    })
  });
  assert.equal(updateParticipantAccount.response.status,200,updateParticipantAccount.payload.error);
  const participantLogout=await request('/api/participant/logout',{method:'POST',body:'{}'});
  assert.equal(participantLogout.response.status,200,participantLogout.payload.error);
  const changedLogin=await request('/api/participant/login',{
    method:'POST',
    body:JSON.stringify({username:'tester.member',password:'participant-new-password'})
  });
  assert.equal(changedLogin.response.status,200,changedLogin.payload.error);
  assert.equal((await request('/api/participant/me')).payload.account.username,'tester.member');
  const participantStatusChange=await request(`/api/admin/pass/members/${memberId}`,{
    method:'PUT',body:JSON.stringify({status:'inactive'})
  });
  assert.equal(participantStatusChange.response.status,401);
  const unauthenticatedCredentialUpdate=await request(`/api/admin/pass/members/${memberId}/account`,{
    method:'PUT',body:JSON.stringify({username:'tester.member',password:'participant-admin-password'})
  },'');
  assert.equal(unauthenticatedCredentialUpdate.response.status,401);
  await request('/api/participant/logout',{method:'POST',body:'{}'});
  await adminLogin();
  const invalidParticipantPassword=await request(`/api/admin/pass/members/${memberId}/account`,{
    method:'PUT',body:JSON.stringify({username:'tester.member',password:'short'})
  });
  assert.equal(invalidParticipantPassword.response.status,400);
  const duplicateParticipantUsername=await request(`/api/admin/pass/members/${memberId}/account`,{
    method:'PUT',body:JSON.stringify({username:'roster.player',password:'participant-admin-password'})
  });
  assert.equal(duplicateParticipantUsername.response.status,409);
  const adminUpdateParticipantAccount=await request(`/api/admin/pass/members/${memberId}/account`,{
    method:'PUT',
    body:JSON.stringify({username:'tester.adminmanaged',password:'participant-admin-password'})
  });
  assert.equal(adminUpdateParticipantAccount.response.status,200,adminUpdateParticipantAccount.payload.error);
  assert.deepEqual(adminUpdateParticipantAccount.payload,{ok:true,username:'tester.adminmanaged'});
  const updatedCredentialDb=new Database(path.join(dataDir,'ifl-events.sqlite'),{readonly:true});
  try {
    const updatedAccount=updatedCredentialDb.prepare(`SELECT username,password_hash
      FROM ifl_participant_accounts WHERE member_id=?`).get(memberId);
    assert.equal(updatedAccount.username,'tester.adminmanaged');
    assert.ok(bcrypt.compareSync('participant-admin-password',updatedAccount.password_hash));
  } finally {
    updatedCredentialDb.close();
  }
  const resetParticipantAccount=await request(`/api/admin/pass/members/${memberId}/account/reset`,{
    method:'POST',body:'{}'
  });
  assert.equal(resetParticipantAccount.response.status,200,resetParticipantAccount.payload.error);
  assert.deepEqual(
    {username:resetParticipantAccount.payload.username,password:resetParticipantAccount.payload.password},
    {username:'tester.adminmanaged',password:'12345678'}
  );
  const resetLogin=await request('/api/participant/login',{
    method:'POST',
    body:JSON.stringify({username:'tester.adminmanaged',password:'12345678'})
  });
  assert.equal(resetLogin.response.status,200,resetLogin.payload.error);
  await request('/api/participant/logout',{method:'POST',body:'{}'});
  await adminLogin();

  const detail=await request(`/api/admin/pass/members/${memberId}`);
  assert.equal(detail.response.status,200,detail.payload.error);
  assert.equal(detail.payload.member.status,'active');
  assert.equal('history' in detail.payload,false);
  assert.equal('events' in detail.payload,false);
  assert.equal('events' in adminData.payload,false);
  assert.equal('logs' in adminData.payload,false);
  assert.equal('gate_users' in adminData.payload,false);
  const adminSessionCookie=adminCookie;
  const deactivateMember=await request(`/api/admin/pass/members/${memberId}`,{
    method:'PUT',body:JSON.stringify({status:'inactive'})
  });
  assert.equal(deactivateMember.response.status,200,deactivateMember.payload.error);
  const inactiveMembers=await request('/api/admin/pass');
  assert.equal(inactiveMembers.payload.members.find(member=>member.id===memberId).status,'inactive');
  const inactiveCard=await request(`/api/pass/card/${token}`);
  assert.equal(inactiveCard.response.status,200,inactiveCard.payload.error);
  assert.equal(inactiveCard.payload.member.status,'inactive');
  assert.equal(inactiveCard.payload.member.source_valid,true);
  const participantLoginWhileMemberInactive=await request('/api/participant/login',{
    method:'POST',
    body:JSON.stringify({username:'tester.adminmanaged',password:'12345678'})
  },'');
  assert.equal(participantLoginWhileMemberInactive.response.status,200,participantLoginWhileMemberInactive.payload.error);
  const participantCardWhileMemberInactive=await request('/api/participant/card',{
    method:'POST',body:'{}'
  });
  assert.equal(participantCardWhileMemberInactive.response.status,200,participantCardWhileMemberInactive.payload.error);
  const inactiveParticipant=await request('/api/participant/me');
  assert.equal(inactiveParticipant.response.status,200,inactiveParticipant.payload.error);
  assert.equal(inactiveParticipant.payload.account.status,'inactive');
  const activateMember=await request(`/api/admin/pass/members/${memberId}`,{
    method:'PUT',body:JSON.stringify({status:'active'})
  },adminSessionCookie);
  assert.equal(activateMember.response.status,200,activateMember.payload.error);
  const reactivatedCard=await request(`/api/pass/card/${token}`);
  assert.equal(reactivatedCard.payload.member.status,'active');
  assert.equal(reactivatedCard.payload.member.source_valid,true);
  assert.equal((await request('/api/gate/scan',{
    method:'POST',body:JSON.stringify({event_id:1,token})
  })).response.status,404);
  assert.equal((await request('/gate')).response.status,410);
  assert.equal('history' in currentCard.payload,false);
  assert.equal('access' in currentCard.payload,false);

  const disableCard=await request(`/api/admin/pass/members/${memberId}/card`,{
    method:'PUT',body:JSON.stringify({enabled:false})
  },adminSessionCookie);
  assert.equal(disableCard.response.status,200,disableCard.payload.error);
  const disabledCard=await request(`/api/pass/card/${token}`);
  assert.equal(disabledCard.response.status,200,disabledCard.payload.error);
  assert.equal(disabledCard.payload.member.card_enabled,false);
  assert.equal(disabledCard.payload.member.status,'active');
  const participantCardWhileDisabled=await request('/api/participant/card',{
    method:'POST',body:'{}'
  });
  assert.equal(participantCardWhileDisabled.response.status,200,participantCardWhileDisabled.payload.error);
  const activeParticipant=await request('/api/participant/me');
  assert.equal(activeParticipant.response.status,200,activeParticipant.payload.error);
  assert.equal(activeParticipant.payload.account.status,'active');
  assert.equal(activeParticipant.payload.account.card_enabled,0);

  const teamLogin=await request('/api/team/login',{
    method:'POST',
    body:JSON.stringify({username:'existing-team',password:'existing-team-password'})
  });
  assert.equal(teamLogin.response.status,200,teamLogin.payload.error);
  const teamSessionCookie=adminCookie;
  const teamPassCards=await request('/api/team/pass-cards',{},teamSessionCookie);
  assert.equal(teamPassCards.response.status,200,teamPassCards.payload.error);
  const teamPlayerCard=teamPassCards.payload.cards.find(card=>card.member_name==='Roster Player');
  assert.ok(teamPlayerCard,`team profile should list its roster player ID Card: ${JSON.stringify(teamPassCards.payload)}`);
  assert.equal('token' in teamPlayerCard,false,'listing should not expose card tokens');
  const nonTeamCardDownload=await request('/api/team/pass-cards/batch',{
    method:'POST',body:JSON.stringify({member_ids:[memberId]})
  },teamSessionCookie);
  assert.equal(nonTeamCardDownload.response.status,404);
  const teamCardDownload=await request('/api/team/pass-cards/batch',{
    method:'POST',body:JSON.stringify({member_ids:[teamPlayerCard.id]})
  },teamSessionCookie);
  assert.equal(teamCardDownload.response.status,200,teamCardDownload.payload.error);
  assert.equal(teamCardDownload.payload.tokens.length,1);
  assert.match(teamCardDownload.payload.tokens[0],/^[A-Za-z0-9_-]{43}$/);
  assert.match((await request(`/player-pass?batch=${teamPlayerCard.id}`,{},'')).response.url,/\/login-tim$/);
  assert.equal((await request(`/player-pass?batch=${teamPlayerCard.id}`,{},teamSessionCookie)).response.status,200);

  const database=new Database(path.join(dataDir,'ifl-events.sqlite'),{readonly:true});
  const storedCard=database.prepare('SELECT token_hash,token_encrypted FROM ifl_member_cards WHERE member_id=?').get(memberId);
  assert.notEqual(storedCard.token_hash,token);
  assert.ok(storedCard.token_encrypted);
  assert.notEqual(storedCard.token_encrypted,token);
  const legacyScanTables=database.prepare(`SELECT name FROM sqlite_master WHERE type='table'
    AND name IN ('ifl_access_logs','ifl_event_access','ifl_pass_events','ifl_gate_users')`).all();
  assert.deepEqual(legacyScanTables,[]);
  database.close();
});
