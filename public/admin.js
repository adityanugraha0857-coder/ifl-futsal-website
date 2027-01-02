(() => {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const escapeHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmtDate = v => { if(!v) return '—'; const d=new Date(`${v}T00:00:00`); return Number.isNaN(d.getTime())?v:new Intl.DateTimeFormat('id-ID',{day:'2-digit',month:'short',year:'numeric'}).format(d); };
  const state = { events: [], matches: [], sponsors: [], news: [], newsCategories: [], selectedNewsId: null, team_players: [], teams: [], teamSearch: '', playerSearch: '', selectedTeamId: null, selectedVotingVoterId: null, event_teams: [], participant_registrations: [], competition_configs: [], standings: {}, settings: {}, voting: {}, username: '', registrationLineups: {}, approvedTeamSearch: '', approvedPlayerSearch: '', selectedApprovedTeamId: null };
  const matchFilters = { event: 'all', category: 'all', stage: 'all', date: 'all' };
  const logoPreviewUrls = { home: '', away: '' };
  let newsThumbnailPreviewUrl = '';
  let eventCategoryBirthYearMinimums = {};
  const msg = (id, text, error=false) => { const el=$(id); el.textContent=text; el.classList.toggle('error',error); };
  async function api(url, options={}) {
    const res = await fetch(url, {
      ...options,
      headers: {
        ...(options.body instanceof Blob ? {'Content-Type':options.body.type} : {}),
        ...(options.body && !(options.body instanceof Blob) ? {'Content-Type':'application/json'} : {}),
        ...(options.headers || {})
      },
      credentials:'same-origin'
    });
    let data={}; try { data=await res.json(); } catch {}
    if(!res.ok) {
      if(res.status===401 && url !== '/api/login') showLogin('Sesi berakhir. Silakan login kembali.');
      const error=data.error || `Permintaan gagal (HTTP ${res.status}).`;
      const message=url==='/api/login'&&/Terlalu banyak percobaan login/i.test(error)
        ?'Terlalu banyak percobaan login. Silakan coba lagi nanti.'
        :error;
      throw new Error(message);
    }
    return data;
  }
  const processSponsorLogo = file => window.iflImageProcessing.removeBackground(file);
  function getParticipantForSide(side) {
    const teamId=getMatchEventTeamId(side);
    if(teamId) return state.event_teams.find(team=>team.id===teamId)||null;
    const select=$(`#${side}TeamSelect`);
    if(!select.hidden&&select.value==='__manual__') return null;
    const teamName=getMatchTeamName(side);
    const normalized=teamName.trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID');
    const candidates=state.event_teams.filter(team=>team.event_id===Number($('#matchEvent').value) &&
      team.event_category===$('#matchCategory').value &&
      team.team_name.trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID')===normalized);
    return candidates.length===1?candidates[0]:null;
  }
  function matchPlayerSuggestions(side,kind) {
    const normalize=value=>String(value||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID');
    const teamName=normalize(getMatchTeamName(side));
    const eventId=Number($('#matchEvent').value||0);
    const category=$('#matchCategory').value;
    const suggestions=new Map();
    const add=(name,number)=>{
      const cleanName=String(name||'').trim().replace(/\s+/g,' ');
      if(cleanName&&!suggestions.has(normalize(cleanName))) {
        const jerseyNumber=number===''||number==null?'':Number(number);
        suggestions.set(normalize(cleanName),{
          name:cleanName,
          number:Number.isInteger(jerseyNumber)&&jerseyNumber>=0?jerseyNumber:''
        });
      }
    };
    (getParticipantForSide(side)?.players||[]).forEach(player=>add(player.name,player.number));
    for(const match of state.matches) {
      const currentTeamId=Number(match[`${side}_event_team_id`]||0);
      const selectedTeamId=getMatchEventTeamId(side);
      if(Number(match.event_id||0)!==eventId||match.event_category!==category||
         (selectedTeamId?currentTeamId!==selectedTeamId:
           (normalize(match[`${side}_team`])!==teamName||currentTeamId))) continue;
      (match.scorers?.[side]||[]).forEach(player=>add(player.name,player.number));
      (match.cards?.[side]||[]).forEach(player=>add(player.name,player.number));
    }
    return [...suggestions.values()].sort((first,second)=>first.name.localeCompare(second.name,'id'));
  }
  function applyPlayerSuggestion(side,row,nameSelector,numberSelector) {
    const normalize=value=>String(value||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID');
    const name=normalize(row.querySelector(nameSelector).value);
    const suggestion=matchPlayerSuggestions(side).find(player=>normalize(player.name)===name);
    const numberInput=row.querySelector(numberSelector);
    if(numberInput.dataset.suggestedNumber!==undefined) {
      if(numberInput.value===numberInput.dataset.suggestedNumber) numberInput.value='';
      delete numberInput.dataset.suggestedNumber;
    }
    if(suggestion&&suggestion.number!=='') {
      numberInput.value=String(suggestion.number);
      numberInput.dataset.suggestedNumber=numberInput.value;
    }
  }
  function playerSuggestionsMarkup(side,kind) {
    return `<datalist id="${side}${kind}Suggestions">${matchPlayerSuggestions(side,kind).map(player=>
      `<option value="${escapeHtml(player.name)}">${player.number!==''?`#${escapeHtml(player.number)}`:''}</option>`
    ).join('')}</datalist>`;
  }
  function fillScorers(side, scorers=[]) {
    const players=getParticipantForSide(side)?.players||[];
    $(`#${side}Scorers`).innerHTML=playerSuggestionsMarkup(side,'Scorer')+
      scorers.map(scorer=>scorerRow(side,players,scorer)).join('');
  }
  function scorerRow(side,players,scorer={}) {
    return `<div class="admin-scorer-row">
      <select data-scorer-player aria-label="Pemain pencetak gol"><option value="">Pilih pemain</option>${players.map(player=>`<option value="${player.id}"${Number(scorer.player_id)===player.id?' selected':''}>#${escapeHtml(player.number)} · ${escapeHtml(player.name)}</option>`).join('')}</select>
      <input data-scorer-name list="${side}ScorerSuggestions" maxlength="100" value="${scorer.player_id?'':escapeHtml(scorer.name||'')}" placeholder="Atau masukkan nama manual" aria-label="Nama pencetak gol">
      <input data-scorer-number type="number" min="0" max="9999" value="${scorer.player_id?'':Number(scorer.number)>0?Number(scorer.number):''}" placeholder="No." aria-label="Nomor punggung (opsional)">
      <input data-scorer-goals type="number" min="1" max="99" value="${scorer.goals??1}" aria-label="Jumlah gol">
      <label class="admin-scorer-own-goal"><input data-scorer-own-goal type="checkbox"${scorer.own_goal?' checked':''} aria-label="Gol bunuh diri"><span>OG</span></label>
      <button class="mini-btn delete" data-remove-scorer type="button">Hapus</button>
    </div>`;
  }
  function collectScorers(side) {
    const rows=[...$(`#${side}Scorers`).querySelectorAll('.admin-scorer-row')];
    const scorers=[];
    for(const row of rows) {
      const playerId=row.querySelector('[data-scorer-player]').value;
      const playerName=row.querySelector('[data-scorer-name]').value.trim();
      const jerseyNumber=row.querySelector('[data-scorer-number]').value;
      const goals=row.querySelector('[data-scorer-goals]').value;
      const ownGoal=row.querySelector('[data-scorer-own-goal]').checked;
      if(!playerId&&!playerName) continue;
      if(!goals||!Number.isInteger(Number(goals))||Number(goals)<1||
         (jerseyNumber!==''&&(!Number.isInteger(Number(jerseyNumber))||Number(jerseyNumber)<0||Number(jerseyNumber)>9999))) {
        throw new Error(`Lengkapi pemain dan jumlah gol untuk tim ${side==='home'?'home':'away'}.`);
      }
      scorers.push({
        ...(playerId?{player_id:Number(playerId)}:{player_name:playerName,jersey_number:jerseyNumber}),
        goals:Number(goals),
        own_goal:ownGoal
      });
    }
    return scorers;
  }
  function fillCards(side, cards=[]) {
    const players=getParticipantForSide(side)?.players||[];
    $(`#${side}Cards`).innerHTML=playerSuggestionsMarkup(side,'Card')+
      cards.map(card=>cardRow(side,players,card)).join('');
  }
  function cardRow(side,players,card={}) {
    return `<div class="admin-scorer-row">
      <select data-card-player aria-label="Pemain penerima kartu"><option value="">Pilih pemain</option>${players.map(player=>`<option value="${player.id}"${Number(card.player_id)===player.id?' selected':''}>#${escapeHtml(player.number)} · ${escapeHtml(player.name)}</option>`).join('')}</select>
      <input data-card-name list="${side}CardSuggestions" maxlength="100" value="${card.player_id?'':escapeHtml(card.name||'')}" placeholder="Atau masukkan nama manual" aria-label="Nama penerima kartu">
      <input data-card-number type="number" min="0" max="9999" value="${card.player_id?'':Number(card.number)>0?Number(card.number):''}" placeholder="No." aria-label="Nomor punggung (opsional)">
      <select data-card-type aria-label="Jenis kartu"><option value="yellow"${card.type==='yellow'?' selected':''}>Kuning</option><option value="red"${card.type==='red'?' selected':''}>Merah</option></select>
      <button class="mini-btn delete" data-remove-card type="button">Hapus</button>
    </div>`;
  }
  function collectCards(side) {
    const rows=[...$(`#${side}Cards`).querySelectorAll('.admin-scorer-row')];
    const cards=[];
    for(const row of rows) {
      const playerId=row.querySelector('[data-card-player]').value;
      const playerName=row.querySelector('[data-card-name]').value.trim();
      const jerseyNumber=row.querySelector('[data-card-number]').value;
      const type=row.querySelector('[data-card-type]').value;
      if(!playerId&&!playerName) continue;
      if(jerseyNumber!==''&&(!Number.isInteger(Number(jerseyNumber))||Number(jerseyNumber)<0||Number(jerseyNumber)>9999)) {
        throw new Error(`Nomor punggung kartu untuk tim ${side==='home'?'home':'away'} tidak valid.`);
      }
      cards.push({
        ...(playerId?{player_id:Number(playerId)}:{player_name:playerName,jersey_number:jerseyNumber}),
        type
      });
    }
    return cards;
  }
  function fillManOfMatch(selectedId='') {
    const options=[];
    for(const side of ['home','away']) {
      const team=getParticipantForSide(side);
      if(!team) continue;
      for(const player of team.players||[]) {
        options.push(`<option value="${player.id}"${Number(selectedId)===player.id?' selected':''}>${escapeHtml(team.team_name)} · #${escapeHtml(player.number)} ${escapeHtml(player.name)}</option>`);
      }
    }
    $('#matchManOfMatch').innerHTML='<option value="">Pilih pemain setelah pertandingan selesai</option>'+options.join('');
    $('#matchManOfMatch').disabled=!options.length;
  }
  const json = data => JSON.stringify(data);
  function showLogin(message='') {
    $('#loginView').style.display='block'; $('#dashboardView').style.display='none';
    if(message) msg('#loginMessage',message,true);
  }
  for(const side of ['home','away']) {
    $(`#add${side==='home'?'Home':'Away'}Scorer`).addEventListener('click',()=>{
      const players=getParticipantForSide(side)?.players||[];
      $(`#${side}Scorers`).insertAdjacentHTML('beforeend',scorerRow(side,players));
    });
    $(`#${side}Scorers`).addEventListener('click',event=>{
      if(event.target.closest('[data-remove-scorer]')) event.target.closest('.admin-scorer-row').remove();
    });
    $(`#${side}Scorers`).addEventListener('input',event=>{
      if(event.target.matches('[data-scorer-name]')) {
        const row=event.target.closest('.admin-scorer-row');
        row.querySelector('[data-scorer-player]').value='';
        applyPlayerSuggestion(side,row,'[data-scorer-name]','[data-scorer-number]');
      }
    });
    $(`#${side}Scorers`).addEventListener('change',event=>{
      if(event.target.matches('[data-scorer-player]')&&event.target.value) event.target.closest('.admin-scorer-row').querySelector('[data-scorer-name]').value='';
      if(event.target.matches('[data-scorer-name]')) {
        applyPlayerSuggestion(side,event.target.closest('.admin-scorer-row'),'[data-scorer-name]','[data-scorer-number]');
      }
    });
    $(`#add${side==='home'?'Home':'Away'}Card`).addEventListener('click',()=>{
      const players=getParticipantForSide(side)?.players||[];
      $(`#${side}Cards`).insertAdjacentHTML('beforeend',cardRow(side,players));
    });
    $(`#${side}Cards`).addEventListener('click',event=>{
      if(event.target.closest('[data-remove-card]')) event.target.closest('.admin-scorer-row').remove();
    });
    $(`#${side}Cards`).addEventListener('input',event=>{
      if(event.target.matches('[data-card-name]')) {
        const row=event.target.closest('.admin-scorer-row');
        row.querySelector('[data-card-player]').value='';
        applyPlayerSuggestion(side,row,'[data-card-name]','[data-card-number]');
      }
    });
    $(`#${side}Cards`).addEventListener('change',event=>{
      if(event.target.matches('[data-card-player]')&&event.target.value) event.target.closest('.admin-scorer-row').querySelector('[data-card-name]').value='';
      if(event.target.matches('[data-card-name]')) {
        applyPlayerSuggestion(side,event.target.closest('.admin-scorer-row'),'[data-card-name]','[data-card-number]');
      }
    });
  }
  function showDashboard(username) {
    $('#loginView').style.display='none'; $('#dashboardView').style.display='block';
    state.username = username || '';
    $('#welcomeText').textContent=`Login sebagai ${username || 'admin'} · Perubahan tersimpan di database`;
    $('#currentAdminUsername').textContent=username || 'admin';
  }
  async function checkSession() {
    try { const s=await api('/api/session'); if(s.authenticated) { showDashboard(s.username); await refreshData(); } else showLogin(); }
    catch { showLogin('Server belum dapat dihubungi. Pastikan aplikasi berjalan.',true); }
  }
  async function refreshData() {
    const [data,teamPlayers,teams,voting,news]=await Promise.all([
      api('/api/admin/data'),
      api('/api/admin/team-players'),
      api('/api/admin/teams'),
      api('/api/admin/voting'),
      api('/api/admin/news')
    ]);
    Object.assign(state,data,{
      team_players:teamPlayers,
      teams:teams.teams||[],
      voting,
      news:news.articles||[],
      newsCategories:news.categories||[]
    });
    state.registrationLineups={};
    renderTables(); renderSponsors(); renderNews(); renderTeamPlayers(); renderTeamAccounts(); renderVoting(); fillSettings(); fillEventOptions(); fillAdminEventTeamRegistrationOptions(); fillStandingsAdminOptions();
  }
  function fillStandingsAdminOptions() {
    const eventSelect=$('#standingsEvent');
    const selectedEvent=state.events.some(event=>event.id===Number(eventSelect.value))
      ?eventSelect.value:String(state.events[0]?.id||'');
    eventSelect.innerHTML='<option value="">Pilih event</option>'+state.events.map(event=>
      `<option value="${event.id}">${escapeHtml(event.title)}</option>`).join('');
    eventSelect.value=selectedEvent;
    const event=state.events.find(item=>item.id===Number(eventSelect.value));
    const categories=event?.categories||[];
    const categorySelect=$('#standingsCategory');
    const selectedCategory=categories.includes(categorySelect.value)?categorySelect.value:categories[0]||'';
    categorySelect.innerHTML=categories.map(category=>
      `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
    categorySelect.value=selectedCategory;
    categorySelect.disabled=!categories.length;
    renderStandingsAdminPreview();
  }
  function renderStandingsAdminPreview() {
    const eventId=Number($('#standingsEvent').value);
    const category=$('#standingsCategory').value;
    const event=state.events.find(item=>item.id===eventId);
    const config=state.competition_configs.find(item=>
      Number(item.event_id)===eventId&&item.event_category===category);
    const published=config?.standings_status==='published';
    $('#standingsAdminStatus').textContent=category
      ?`Status saat ini: ${published?'Dipublikasikan':'Draf'} · ${category}`
      :'Tambahkan event dengan kategori pertandingan untuk mengelola klasemen.';
    const teams=state.standings?.[eventId]?.[category]?.[0]?.teams||[];
    $('#standingsAdminPreview').innerHTML=teams.length?`
      <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>POS</th><th>TIM</th><th>MAIN</th><th>MENANG</th><th>SERI</th><th>KALAH</th><th>GM</th><th>GK</th><th>SG</th><th>POIN</th></tr></thead>
      <tbody>${teams.map((team,index)=>`<tr><td>${index+1}</td><td><b>${escapeHtml(team.team)}</b></td><td>${team.played}</td><td>${team.wins}</td><td>${team.draws}</td><td>${team.losses}</td><td>${team.goals_for}</td><td>${team.goals_against}</td><td>${team.goal_difference}</td><td><b>${team.points}</b></td></tr>`).join('')}</tbody></table></div>`
      :'<p class="password-hint">Belum ada hasil fase grup/liga untuk ditampilkan.</p>';
    renderPlayoffFixtureSetup(event,category,teams);
  }
  function renderPlayoffFixtureSetup(event,category,teams) {
    const container=$('#playoffFixtureSetup');
    if(!event||!IFLPlayoff.normalizeName(event.title).includes('iflstudentseries7')) {
      container.innerHTML='';
      return;
    }
    const plan=IFLPlayoff.buildPlayoffPlan(category,teams);
    if(!plan) {
      container.innerHTML='';
      return;
    }
    const total=plan.fixtures.length+plan.knockoutRounds.reduce((count,round)=>count+round.fixtures.length,0)+
      (plan.knockoutRounds.length?1:0);
    const matches=state.matches.filter(match=>
      Number(match.event_id)===event.id&&match.event_category===category&&match.phase==='knockout'&&
      (match.generated_bracket||Number(match.bracket_round)===0)
    ).sort((first,second)=>
      Number(first.bracket_round)-Number(second.bracket_round)||
      Number(first.bracket_position)-Number(second.bracket_position)||
      first.id-second.id
    );
    const playoffMatches=matches.filter(match=>
      Number(match.bracket_round)===0||normalizeMatchRound(match.round_name).startsWith('playoff')
    );
    const knockoutMatches=matches.filter(match=>!playoffMatches.includes(match));
    const renderRows=items=>items.length?items.map(match=>{
      const score=match.home_score==null||match.away_score==null
        ?'VS':`${Number(match.home_score)} : ${Number(match.away_score)}`;
      const penalties=match.home_penalty_score==null||match.away_penalty_score==null
        ?'':`<small>Penalti ${Number(match.home_penalty_score)} : ${Number(match.away_penalty_score)}</small>`;
      return `<tr>
        <td><b>${escapeHtml(match.home_team)} vs ${escapeHtml(match.away_team)}</b><small>${escapeHtml(match.round_name||'')}</small></td>
        <td>${escapeHtml(fmtDate(match.match_date))}<small>${escapeHtml(match.match_time||'Jam belum diatur')}</small></td>
        <td><b>${score}</b>${penalties}</td>
        <td>${escapeHtml(match.status||'Terjadwal')}</td>
        <td><button class="mini-btn" type="button" data-edit-playoff-match="${match.id}">JADWAL / SKOR / GOL</button></td>
      </tr>`;
    }).join(''):'<tr><td colspan="5">Fixture belum disiapkan.</td></tr>';
    const renderStage=(title,items)=>`<section class="admin-playoff-stage">
      <h4>${title}<span>${items.length} pertandingan</span></h4>
      <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>PERTANDINGAN</th><th>TANGGAL / JAM</th><th>SKOR</th><th>STATUS</th><th>EDIT</th></tr></thead>
      <tbody>${renderRows(items)}</tbody></table></div>
    </section>`;
    container.innerHTML=`<div class="admin-playoff-fixture-setup">
      <h3>Kelola Playoff &amp; Knockout · ${escapeHtml(category)}</h3>
      <p class="password-hint">${plan.warning?escapeHtml(plan.warning):`${matches.length} dari ${total} fixture siap dikelola. Nama tim dan peserta babak berikutnya mengikuti klasemen serta pemenang otomatis.`}</p>
      <button class="admin-btn secondary" id="preparePlayoffMatches" type="button" ${plan.warning?'disabled':''}>SIAPKAN / PERBARUI FIXTURE ↗</button>
      <p class="form-message" id="playoffFixtureMessage" role="status"></p>
      ${renderStage('FASE PLAYOFF',playoffMatches)}
      ${renderStage('FASE KNOCKOUT',knockoutMatches)}
    </div>`;
  }
  function fillAdminEventTeamRegistrationOptions() {
    $('#adminRegistrationEvent').innerHTML='<option value="">Pilih event</option>'+state.events.map(event =>
      `<option value="${event.id}">${escapeHtml(event.title)}</option>`).join('');
    $('#adminRegistrationTeam').innerHTML='<option value="">Pilih tim</option>'+ (state.teams||[]).map(team =>
      `<option value="${team.id}">${escapeHtml(team.team_name)}</option>`).join('');
    fillAdminRegistrationCategories();
    renderAdminRegistrationMembers();
  }
  function fillAdminRegistrationCategories() {
    const event=(state.events||[]).find(item=>item.id===Number($('#adminRegistrationEvent').value));
    $('#adminRegistrationCategory').innerHTML=(event?.categories||[]).map(category =>
      `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
    $('#adminRegistrationCategory').disabled=!(event?.categories||[]).length;
  }
  function birthYearRuleForAdminRegistration(category) {
    const event=(state.events||[]).find(item=>item.id===Number($('#adminRegistrationEvent').value));
    const rules=event?.category_birth_year_minimums||{};
    const key=Object.keys(rules).find(name=>name.toLocaleLowerCase('id-ID')===category.toLocaleLowerCase('id-ID'));
    if(!key) return null;
    const raw=rules[key];
    if(typeof raw==='number') return {min:raw,max:null};
    if(!raw||typeof raw!=='object') return null;
    return {min:Number.isInteger(raw.min)?raw.min:null,max:Number.isInteger(raw.max)?raw.max:null};
  }
  function renderAdminRegistrationMembers() {
    const team=(state.teams||[]).find(item=>item.id===Number($('#adminRegistrationTeam').value));
    const category=$('#adminRegistrationCategory').value;
    const rule=birthYearRuleForAdminRegistration(category);
    const players=team?.players||[];
    $('#adminRegistrationPlayers').innerHTML=players.length?players.map(player=>{
      const birthYear=/^(\d{4})-\d{2}-\d{2}$/.exec(player.birth_date||'')?.[1];
      const eligible=!rule||(birthYear&&(rule.min===null||Number(birthYear)>=rule.min)&&(rule.max===null||Number(birthYear)<=rule.max));
      const verification=Number(player.verified)===1?'Terverifikasi':'Belum terverifikasi';
      return `<label class="admin-registration-member"><input type="checkbox" value="${player.id}" data-admin-registration-player><span><strong>${escapeHtml(player.name)}</strong><small>${birthYear?`Lahir ${birthYear}`:'Tanggal lahir belum lengkap'} · ${verification}${eligible?'':` · Di luar batas${rule.min!==null&&rule.max!==null?` ${rule.min}-${rule.max}`:''}`}</small></span></label>`;
    }).join(''):'<p class="password-hint">Pilih tim yang memiliki pemain.</p>';
    const staff=team?.staff||[];
    $('#adminRegistrationStaff').innerHTML=staff.length?staff.map(member=>`<label class="admin-registration-member"><input type="checkbox" value="${member.id}" data-admin-registration-staff><span><strong>${escapeHtml(member.name)}</strong><small>${escapeHtml(member.role||member.position||'Pelatih/ofisial')}</small></span></label>`).join(''):'<p class="password-hint">Pilih tim yang memiliki pelatih/ofisial.</p>';
  }
  function renderVoting() {
    const voting=state.voting||{};
    const stats=voting.stats||{};
    $('#votingStats').innerHTML=[
      ['AKUN PEMILIH',stats.voters||0],
      ['TRANSAKSI MENUNGGU',stats.pending_payments||0],
      ['TOTAL VOTE',stats.votes||0],
      ['POIN SUDAH DIBELI',stats.approved_points||0],
      ['POIN DI SALDO',stats.points_in_wallet||0]
    ].map(([label,value])=>`<div class="voting-admin-stat"><span>${label}</span><strong>${Number(value).toLocaleString('id-ID')}</strong></div>`).join('');
    const automaticPayments=voting.payment_mode==='automatic';
    $('#votingPaymentMode').textContent=automaticPayments
      ? `QRIS otomatis Midtrans (${voting.midtrans_environment}). Pastikan Payment Notification URL di dashboard Midtrans adalah ${location.origin}/midtrans/notification.`
      : 'Mode manual: unggah QRIS resmi. Admin memeriksa bukti pembayaran sebelum poin diberikan.';
    $('#votingConfigForm').querySelectorAll('input,textarea,button').forEach(element=>{element.disabled=automaticPayments;});
    $('#votingQrisInstructions').value=voting.qris_instructions||'';
    $('#votingQrisPreview').innerHTML=automaticPayments
      ? '<p class="password-hint">QRIS unik dibuat otomatis untuk setiap transaksi.</p>'
      : voting.qris_image_url
      ? `<img src="${escapeHtml(voting.qris_image_url)}?v=${Date.now()}" alt="QRIS pembayaran voting"><small class="password-hint">QRIS aktif untuk pembelian voucher.</small>`
      : '<p class="password-hint">QRIS belum diunggah. Pembelian voucher masih dinonaktifkan.</p>';
    $('#removeVotingQris').disabled=automaticPayments||!voting.qris_image_url;
    const voterOptions=(voting.voters||[]).map(voter=>`<option value="${voter.id}">${escapeHtml(voter.name)} · ${escapeHtml(voter.email)} · saldo ${Number(voter.balance).toLocaleString('id-ID')} pt</option>`).join('');
    $('#votingManualVoter').innerHTML='<option value="">Pilih pemilih</option>' + voterOptions;
    $('#votingManualVoter').disabled = !voterOptions;
    $('#votingManualPoints').disabled = !voterOptions;
    $('#votingManualNote').disabled = !voterOptions;
    $('#votingCategoriesTable').innerHTML=voting.categories?.length?voting.categories.map(category=>`
      <tr>
        <td><b>${escapeHtml(category.event_title)}</b></td>
        <td>${escapeHtml(category.event_category)}</td>
        <td>${Number(category.votes).toLocaleString('id-ID')}</td>
        <td><span class="voting-admin-status${category.is_open?' open':''}">${category.is_open?'DIBUKA':'DITUTUP'}</span></td>
        <td><button class="mini-btn" type="button" data-voting-category="${category.event_id}" data-voting-name="${escapeHtml(category.event_category)}" data-next-open="${!category.is_open}">${category.is_open?'TUTUP VOTING':'BUKA VOTING'}</button></td>
      </tr>`).join(''):'<tr><td colspan="5">Buat event dan kategori pertandingan terlebih dahulu.</td></tr>';
    const paymentGroups=new Map();
    (voting.payments||[]).forEach(payment=>{
      if(!paymentGroups.has(payment.voter_id)) {
        paymentGroups.set(payment.voter_id,{
          id:payment.voter_id,
          name:payment.voter_name,
          email:payment.voter_email,
          whatsapp:payment.voter_whatsapp,
          payments:[]
        });
      }
      paymentGroups.get(payment.voter_id).payments.push(payment);
    });
    const paymentAccounts=[...paymentGroups.values()].map(account=>({
      ...account,
      adminPending:account.payments.filter(payment=>payment.status==='pending'&&!payment.provider_order_id).length,
      pendingPayments:account.payments.filter(payment=>payment.status==='pending').length
    }));
    paymentAccounts.sort((a,b)=>Number(b.adminPending>0)-Number(a.adminPending>0));
    if(!paymentAccounts.some(account=>account.id===state.selectedVotingVoterId)) state.selectedVotingVoterId=null;
    $('#votingPaymentAccounts').innerHTML=paymentAccounts.length?paymentAccounts.map(account=>{
      return `<button class="voting-payment-account" type="button" data-voting-payment-account="${account.id}" aria-pressed="${account.id===state.selectedVotingVoterId}">
        <span class="voting-payment-account-info"><b>${escapeHtml(account.name)}</b><small>${escapeHtml(account.email)} · ${escapeHtml(account.whatsapp)}</small></span>
        <span class="voting-payment-account-counts"><b>${account.payments.length} TRANSAKSI</b>${account.adminPending?`<em class="pending-review">${account.adminPending} BELUM DISETUJUI ADMIN</em>`:account.pendingPayments?`<em>${account.pendingPayments} MENUNGGU PEMBAYARAN</em>`:'<span>SEMUA DIPROSES</span>'}</span>
        <span class="voting-payment-account-open">LIHAT DETAIL <b>↗</b></span>
      </button>`;
    }).join(''):'<p class="team-registration-empty">Belum ada transaksi voucher.</p>';
    const selectedAccount=paymentAccounts.find(account=>account.id===state.selectedVotingVoterId);
    $('#votingPaymentDetail').hidden=!selectedAccount;
    $('#votingPaymentAccountHeading').innerHTML=selectedAccount?`
      <div><p class="eyebrow">AKUN PEMILIH</p><h3>${escapeHtml(selectedAccount.name)}</h3><small>${escapeHtml(selectedAccount.email)} · ${escapeHtml(selectedAccount.whatsapp)}</small></div>
      <span>${selectedAccount.payments.length} transaksi · ${selectedAccount.payments.filter(payment=>payment.status==='pending').length} menunggu</span>`:'';
    $('#votingPaymentsTable').innerHTML=selectedAccount?selectedAccount.payments.map(payment=>`
      <tr>
        <td><b>${escapeHtml(fmtDate(payment.created_at))}</b><br><span class="password-hint">Transaksi #${payment.id}</span></td>
        <td>${escapeHtml(new Intl.NumberFormat('id-ID',{style:'currency',currency:'IDR',maximumFractionDigits:0}).format(payment.amount))}<br><span class="password-hint">${payment.points} poin</span></td>
        <td>${payment.provider_order_id?`<span class="password-hint">QRIS MIDTRANS<br>${escapeHtml(payment.provider_status||'menunggu')}</span>`:payment.proof_url?`<a class="voting-proof-link" href="${escapeHtml(payment.proof_url)}" target="_blank" rel="noopener noreferrer">BUKA BUKTI ↗</a>`:'<span class="password-hint">Belum ada bukti</span>'}</td>
        <td><span class="voting-admin-status${payment.status==='approved'?' open':''}">${payment.status==='approved'?'DISETUJUI':payment.status==='rejected'?'DITOLAK':'MENUNGGU'}</span>${payment.reviewer?`<br><span class="password-hint">oleh ${escapeHtml(payment.reviewer)}</span>`:''}</td>
        <td>${payment.status==='pending'&&!payment.provider_order_id?`<div class="voting-review-actions"><button class="mini-btn" type="button" data-voting-payment="${payment.id}" data-voting-decision="approved"${payment.proof_url?'':' disabled'}>SETUJUI</button><button class="mini-btn delete" type="button" data-voting-payment="${payment.id}" data-voting-decision="rejected">TOLAK</button></div>`:payment.status==='pending'?'Menunggu pembayaran QRIS':'—'}</td>
      </tr>`).join(''):'';
    $('#votingLeaderboardTable').innerHTML=voting.leaderboard?.length?voting.leaderboard.map(player=>`
      <tr><td><b>${escapeHtml(player.event_title||'Event dihapus')}</b><br><span class="password-hint">${escapeHtml(player.event_category)}</span></td><td>${escapeHtml(player.player_name)} · #${escapeHtml(player.player_number)}</td><td>${escapeHtml(player.team_name)}</td><td><b>${Number(player.points).toLocaleString('id-ID')}</b></td></tr>
    `).join(''):'<tr><td colspan="4">Belum ada vote.</td></tr>';
    $('#votingActivityTable').innerHTML=voting.recent_votes?.length?voting.recent_votes.map(activity=>`
      <tr><td>${escapeHtml(fmtDate(activity.created_at))}</td><td><b>${escapeHtml(activity.voter_name)}</b><br><span class="password-hint">${escapeHtml(activity.voter_email)}</span></td><td>${escapeHtml(activity.event_title||'Event dihapus')}<br><span class="password-hint">${escapeHtml(activity.event_category)}</span></td><td>${escapeHtml(activity.player_name)} · #${escapeHtml(activity.player_number)}<br><span class="password-hint">${escapeHtml(activity.team_name)}</span></td></tr>
    `).join(''):'<tr><td colspan="4">Belum ada aktivitas voting.</td></tr>';
  }
  function renderTables() {
    $('#eventsTable').innerHTML=state.events.length ? state.events.map(e=>`<tr><td><b>${escapeHtml(e.title)}</b><br><span style="color:#918978">${escapeHtml(e.category)} · ${escapeHtml(e.location)} · ${Number(e.participant_count)||0} tim peserta · Maks. ${Number(e.max_players_per_team)||30} pemain/tim</span>${e.categories?.length?`<br><span style="color:#d8b860">Kategori: ${e.categories.map(escapeHtml).join(' · ')}</span>`:''}</td><td>${escapeHtml(fmtDate(e.start_date))}${e.end_date?`<br>— ${escapeHtml(fmtDate(e.end_date))}`:''}</td><td>${escapeHtml(e.status)}</td><td><div class="table-actions"><button class="mini-btn" data-export-player-names="${e.id}" type="button">Nama pemain Excel</button><button class="mini-btn" data-edit-event="${e.id}">Edit</button><button class="mini-btn delete" data-delete-event="${e.id}">Hapus</button></div></td></tr>`).join('') : '<tr><td colspan="4">Belum ada event. Tambahkan event pertama melalui form di atas.</td></tr>';
    renderTeamEventRegistrationQueue();
    renderMatchTable();
  }
  function renderTeamEventRegistrationQueue() {
    const pending=state.participant_registrations.filter(registration=>registration.status==='pending');
    $('#teamEventRegistrationQueueCount').textContent=`${pending.length} menunggu`;
    $('#teamEventRegistrationCards').innerHTML=pending.length?pending.map(registration=>{
      if(!state.registrationLineups[registration.id]) state.registrationLineups[registration.id]=[...(registration.roster?.players||[])];
      const players=state.registrationLineups[registration.id];
      const staff=registration.roster?.staff||[];
      const roster=registration.roster?`<details class="team-registration-review-roster" open>
        <summary><span>ROSTER TIM</span><b>${players.length} pemain · ${staff.length} staf</b></summary>
        <div class="team-registration-review-groups">
          ${players.length?`<section><h4>PEMAIN</h4><ul>${players.map((player,index)=>{
            const birthDetails=player.birth_place||player.birth_date
              ? [player.birth_place,player.birth_date?fmtDate(player.birth_date):''].filter(Boolean).join(' · ')
              : player.birth_info||'Tempat/tanggal lahir belum tersedia';
            const photo=player.photo
              ? `<img src="/team-logos/${encodeURIComponent(player.photo)}" alt="Foto ${escapeHtml(player.name)}" loading="lazy">`
              : '<span>FOTO</span>';
            const verified=Number(player.verified)===1;
            return `<li class="team-registration-member">
              <span class="team-registration-member-photo">${photo}</span>
              <span class="team-registration-member-info">
                <strong>${player.number==null?'':`#${escapeHtml(player.number)} · `}${escapeHtml(player.name)}</strong>
                <small>${escapeHtml(player.position||'Posisi belum diisi')}</small>
                <small>${escapeHtml(birthDetails)}</small>
                <b class="team-registration-verification ${verified?'is-verified':'is-unverified'}">${verified?'TERVERIFIKASI':'BELUM TERVERIFIKASI'}</b>
              </span>
              <span class="team-registration-lineup-actions">
                <button type="button" class="mini-btn" data-lineup-sort="up" data-registration-id="${registration.id}" data-player-index="${index}" ${index===0?'disabled':''}>▲</button>
                <button type="button" class="mini-btn" data-lineup-sort="down" data-registration-id="${registration.id}" data-player-index="${index}" ${index===players.length-1?'disabled':''}>▼</button>
                <button type="button" class="mini-btn delete" data-lineup-remove data-registration-id="${registration.id}" data-player-index="${index}" ${players.length===1?'disabled':''}>Hapus</button>
              </span>
            </li>`;
          }).join('')}</ul></section>`:''}
          ${staff.length?`<section><h4>PELATIH &amp; OFISIAL</h4><ul>${staff.map(member=>{
            const photo=member.photo
              ? `<img src="/team-logos/${encodeURIComponent(member.photo)}" alt="Foto ${escapeHtml(member.name)}" loading="lazy">`
              : '<span>FOTO</span>';
            return `<li class="team-registration-member">
              <span class="team-registration-member-photo">${photo}</span>
              <span class="team-registration-member-info">
                <strong>${escapeHtml(member.name)}</strong>
                <small>${escapeHtml(member.role)} · ${escapeHtml(member.position||'Jabatan belum diisi')}</small>
              </span>
            </li>`;
          }).join('')}</ul></section>`:''}
        </div>
        ${(()=>{
          const available=(state.team_players||[]).filter(player=>player.team_account_id===registration.team_account_id&&
            !players.some(selected=>Number(selected.team_account_player_id||selected.id)===Number(player.id)));
          return available.length?`<div class="team-registration-add-player">
            <select data-add-player-select="${registration.id}" aria-label="Pilih pemain tambahan">
              <option value="">Pilih pemain untuk ditambahkan</option>
              ${available.map(player=>`<option value="${player.id}">${escapeHtml(player.name)} · #${escapeHtml(player.number??'-')} · ${Number(player.verified)===1?'Terverifikasi':'Belum terverifikasi'}</option>`).join('')}
            </select>
            <button type="button" class="mini-btn" data-lineup-add data-registration-id="${registration.id}">Tambah pemain</button>
          </div>`:'';
        })()}
        <button type="button" class="mini-btn team-registration-save-lineup" data-lineup-save="${registration.id}">Simpan lineup</button>
      </details>`:'<p class="team-registration-no-roster">Roster belum tersedia.</p>';
      const teamLogo=registration.logo_name
        ? `<img src="/team-logos/${encodeURIComponent(registration.logo_name)}" alt="Logo ${escapeHtml(registration.team_name)}">`
        : `<span>${escapeHtml(registration.team_name.trim().slice(0,1).toLocaleUpperCase('id-ID')||'T')}</span>`;
      return `<article class="team-registration-review-card">
        <header class="team-registration-review-heading">
          <div class="team-registration-review-event">
            <span class="eyebrow">EVENT · ${escapeHtml(registration.event_category||'TANPA KATEGORI')}</span>
            <h3>${escapeHtml(registration.event_title)}</h3>
          </div>
          <span class="team-registration-review-logo">${teamLogo}</span>
        </header>
        <div class="team-registration-review-team">
          <div><span class="eyebrow">TIM PENDAFTAR</span><h4>${escapeHtml(registration.team_name)}</h4><small>Akun tim</small></div>
          <span class="team-registration-pending">MENUNGGU</span>
        </div>
        ${roster}
        <div class="team-registration-review-actions">
          <button class="mini-btn" type="button" data-review-team-registration="${registration.id}" data-review-status="approved">SETUJUI</button>
          <button class="mini-btn delete" type="button" data-review-team-registration="${registration.id}" data-review-status="rejected">TOLAK</button>
        </div>
      </article>`;
    }).join(''):'<p class="team-registration-empty">Belum ada pendaftaran tim yang menunggu persetujuan.</p>';
    renderApprovedTeamRegistrationCards();
  }
  function renderApprovedTeamRegistrationCards() {
    const registrations=(state.event_teams||[]).map(team=>({
      ...team,
      event_title:state.events.find(event=>event.id===team.event_id)?.title||'Event dihapus'
    })).sort((a,b)=>String(a.event_title).localeCompare(String(b.event_title),'id')||
      String(a.team_name||'').localeCompare(String(b.team_name||''),'id')||a.id-b.id);
    const selected=registrations.find(team=>team.id===state.selectedApprovedTeamId);
    if(state.selectedApprovedTeamId&&!selected) state.selectedApprovedTeamId=null;
    if(selected) {
      $('#approvedTeamBrowser').hidden=true;
      $('#approvedTeamDetail').hidden=false;
      const roster=selected;
      const categories=state.events.find(item=>item.id===selected.event_id)?.categories||[];
      const categoryOptions=categories
        .map(category=>`<option value="${escapeHtml(category)}"${category===selected.event_category?' selected':''}>${escapeHtml(category)}</option>`).join('');
      const playerRoster=roster.players||[];
      const currentTeamPlayerIds=new Set(playerRoster.map(player=>Number(player.team_account_player_id)).filter(id=>id>0));
      const availableTeamPlayers=selected.team_account_id==null?[]:(state.team_players||[]).filter(player=>
        Number(player.team_account_id)===Number(selected.team_account_id)&&!currentTeamPlayerIds.has(Number(player.id))
      );
      const staffRoster=roster.staff||[];
      const currentTeamStaffIds=new Set(staffRoster.map(member=>Number(member.team_account_staff_id)).filter(id=>id>0));
      const availableTeamStaff=selected.team_account_id==null?[]:(state.teams||[])
        .find(team=>Number(team.id)===Number(selected.team_account_id))?.staff?.filter(member=>
          !currentTeamStaffIds.has(Number(member.id))
        )||[];
      const players=playerRoster.map(player=>`
        <div class="approved-roster-row" data-approved-player-row>
          <input type="hidden" data-member-id value="${Number(player.id)}">
          <input type="hidden" data-team-account-player-id value="${Number(player.team_account_player_id)||''}">
          <input data-member-name value="${escapeHtml(player.name)}" maxlength="100" aria-label="Nama pemain">
          <input data-member-number type="number" min="0" max="9999" value="${escapeHtml(player.number)}" aria-label="Nomor punggung">
          <input data-member-position value="${escapeHtml(player.position||'')}" maxlength="60" aria-label="Posisi pemain" placeholder="Posisi">
          <button type="button" class="mini-btn delete" data-remove-approved-member aria-label="Hapus pemain"${playerRoster.length<=1?' disabled':''}>Hapus</button>
        </div>`).join('');
      const playerChoices=availableTeamPlayers.length?availableTeamPlayers.map(player=>`
        <label class="approved-player-choice">
          <input type="checkbox" data-approved-player-choice value="${Number(player.id)}">
          <span><strong>#${escapeHtml(player.number??'-')} · ${escapeHtml(player.name)}</strong><small>${escapeHtml(player.position||'Pemain')} · ${Number(player.verified)===1?'Terverifikasi':'Belum terverifikasi'}</small></span>
        </label>`).join(''):'<p class="team-registration-empty" data-approved-player-empty>Tidak ada pemain lain dari profil tim ini.</p>';
      const staff=staffRoster.map(member=>`
        <div class="approved-roster-row staff" data-approved-staff-row>
          <input type="hidden" data-member-id value="${Number(member.id)}">
          <input type="hidden" data-team-account-staff-id value="${Number(member.team_account_staff_id)||''}">
          <input data-member-name value="${escapeHtml(member.name)}" maxlength="100" aria-label="Nama staf">
          <select data-member-role aria-label="Peran staf"><option${member.role==='Pelatih'?' selected':''}>Pelatih</option><option${member.role==='Ofisial'?' selected':''}>Ofisial</option></select>
          <input data-member-position value="${escapeHtml(member.position||'')}" maxlength="60" aria-label="Jabatan staf" placeholder="Jabatan">
          <button type="button" class="mini-btn delete" data-remove-approved-member aria-label="Hapus staf">Hapus</button>
        </div>`).join('');
      const staffChoices=availableTeamStaff.length?availableTeamStaff.map(member=>`
        <label class="approved-player-choice">
          <input type="checkbox" data-approved-staff-choice value="${Number(member.id)}">
          <span><strong>${escapeHtml(member.name)}</strong><small>${escapeHtml(member.role)} · ${escapeHtml(member.position||'Jabatan belum diisi')}</small></span>
        </label>`).join(''):'<p class="team-registration-empty" data-approved-staff-empty>Tidak ada staf lain dari profil tim ini.</p>';
      const logo=selected.logo_name
        ? `<img src="/team-logos/${encodeURIComponent(selected.logo_name)}" alt="Logo ${escapeHtml(selected.team_name)}">`
        : `<span>${escapeHtml(selected.team_name.slice(0,1).toUpperCase())}</span>`;
      $('#approvedTeamDetailContent').innerHTML=`<article class="team-registration-review-card approved-team-card" data-approved-team-card="${selected.id}">
        <header class="team-registration-review-heading">
          <div class="team-registration-review-event"><span class="eyebrow">EVENT · ${escapeHtml(selected.event_title)}</span><small>${escapeHtml(selected.event_category)}</small></div>
          <span class="team-registration-review-logo">${logo}</span>
        </header>
        <form data-approved-team-form="${selected.id}">
          <div class="approved-team-fields">
            <label>NAMA TIM<input name="team_name" required maxlength="100" value="${escapeHtml(selected.team_name)}"></label>
            <label>KATEGORI<select name="event_category" required>${categoryOptions}</select></label>
          </div>
          <section class="approved-roster-editor">
            <h4>PEMAIN <span>${playerRoster.length}</span></h4>
            <div data-approved-players>${players||'<p class="team-registration-empty">Belum ada pemain.</p>'}</div>
            <button type="button" class="mini-btn" data-add-approved-player>+ TAMBAH PEMAIN</button>
            <div class="approved-player-picker" data-approved-player-picker hidden>
              <p>Pilih pemain dari profil tim. Pemain yang sudah ada di roster ini tidak ditampilkan.</p>
              <div class="approved-player-picker-list" data-approved-player-picker-list>${playerChoices}</div>
              <div class="approved-player-picker-actions">
                <button type="button" class="mini-btn" data-add-selected-approved-players${availableTeamPlayers.length?' disabled':''}>TAMBAHKAN YANG DIPILIH</button>
                <button type="button" class="mini-btn" data-add-manual-approved-player>TAMBAH MANUAL</button>
                <button type="button" class="mini-btn" data-close-approved-player-picker>TUTUP</button>
              </div>
            </div>
          </section>
          <section class="approved-roster-editor">
            <h4>PELATIH &amp; OFISIAL <span>${staffRoster.length}</span></h4>
            <div data-approved-staff>${staff||'<p class="team-registration-empty">Belum ada staf.</p>'}</div>
            <button type="button" class="mini-btn" data-add-approved-staff>+ TAMBAH STAF</button>
            <div class="approved-player-picker" data-approved-staff-picker hidden>
              <p>Pilih staf dari profil tim. Staf yang sudah ada di roster ini tidak ditampilkan.</p>
              <div class="approved-player-picker-list" data-approved-staff-picker-list>${staffChoices}</div>
              <div class="approved-player-picker-actions">
                <button type="button" class="mini-btn" data-add-selected-approved-staff${availableTeamStaff.length?' disabled':''}>TAMBAHKAN YANG DIPILIH</button>
                <button type="button" class="mini-btn" data-add-manual-approved-staff>TAMBAH MANUAL</button>
                <button type="button" class="mini-btn" data-close-approved-staff-picker>TUTUP</button>
              </div>
            </div>
          </section>
          <div class="approved-team-actions">
            <button class="mini-btn" type="submit">SIMPAN PERUBAHAN</button>
            <button class="mini-btn delete" type="button" data-delete-approved-team="${selected.id}">HAPUS TIM</button>
          </div>
        </form>
      </article>`;
      filterApprovedTeamPlayers();
      return;
    }

    $('#approvedTeamBrowser').hidden=false;
    $('#approvedTeamDetail').hidden=true;
    const query=String(state.approvedTeamSearch||'').trim().toLocaleLowerCase('id-ID');
    const filtered=registrations.filter(team=>
      !query||String(team.team_name||'').toLocaleLowerCase('id-ID').includes(query));
    const groups=new Map();
    for(const team of filtered) {
      const eventId=String(team.event_id??'unknown');
      if(!groups.has(eventId)) groups.set(eventId,[]);
      groups.get(eventId).push(team);
    }
    $('#approvedTeamRegistrationCards').innerHTML=groups.size?[...groups.values()].map(eventRegistrations=>{
      const eventTitle=eventRegistrations[0].event_title||'Event dihapus';
      const cards=eventRegistrations.map(team=>{
        const players=team.players||[];
        const staff=team.staff||[];
        const logo=team.logo_name
          ? `<img src="/team-logos/${encodeURIComponent(team.logo_name)}" alt="Logo ${escapeHtml(team.team_name)}" loading="lazy">`
          : `<span class="admin-team-logo-empty">${escapeHtml(team.team_name.trim().slice(0,2).toLocaleUpperCase('id-ID')||'T')}</span>`;
        return `<article class="admin-team-card approved-event-team-card">
          <button class="admin-team-card-main" type="button" data-open-approved-team="${team.id}" aria-label="Buka tim ${escapeHtml(team.team_name)}">
            <span class="admin-team-logo">${logo}</span>
            <span class="admin-team-card-info"><b>${escapeHtml(team.team_name)}</b><small>${escapeHtml(team.event_category||'Tanpa kategori')}</small></span>
            <span class="admin-team-counts"><b>${players.length} PEMAIN</b><b>${staff.length} STAF</b></span>
            <span class="admin-team-open">BUKA <b>↗</b></span>
          </button>
        </article>`;
      }).join('');
      return `<section class="approved-event-group">
        <header class="approved-event-group-heading"><h3>${escapeHtml(eventTitle)}</h3><span>${eventRegistrations.length} tim disetujui</span></header>
        <div class="admin-team-grid">${cards}</div>
      </section>`;
    }).join(''):registrations.length
      ?'<p class="team-registration-empty">Nama tim tidak ditemukan.</p>'
      :'<p class="team-registration-empty">Belum ada tim peserta yang disetujui.</p>';
  }
  function filterApprovedTeamPlayers() {
    const query=String(state.approvedPlayerSearch||'').trim().toLocaleLowerCase('id-ID');
    $('#approvedTeamDetailContent').querySelectorAll('[data-approved-player-row]').forEach(row=>{
      const name=row.querySelector('[data-member-name]').value.toLocaleLowerCase('id-ID');
      row.hidden=Boolean(query&&!name.includes(query));
    });
  }
  function renderSponsors() {
    const sponsors=Array.isArray(state.sponsors)?state.sponsors:[];
    $('#sponsorsTable').innerHTML=sponsors.length?sponsors.map(sponsor=>`<tr>
      <td><img class="admin-sponsor-logo" src="/team-logos/${encodeURIComponent(sponsor.logo_name)}" alt="Logo ${escapeHtml(sponsor.name)}"></td>
      <td><b>${escapeHtml(sponsor.name)}</b>${sponsor.role?`<br><span class="password-hint">${escapeHtml(sponsor.role)}</span>`:''}</td>
      <td><a href="${escapeHtml(sponsor.link_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sponsor.link_url)}</a></td>
      <td><button class="mini-btn delete" type="button" data-delete-sponsor="${sponsor.id}">Hapus</button></td>
    </tr>`).join(''):'<tr><td colspan="4">Belum ada sponsor. Tambahkan sponsor melalui form di atas.</td></tr>';
  }
  function renderNewsGallery(images=[]) {
    $('#newsGalleryAdmin').innerHTML=images.length?images.map(image=>`<div class="news-admin-gallery-item">
      <img src="/news-images/${encodeURIComponent(image.image_name)}" alt="Foto galeri berita" loading="lazy">
      <button class="mini-btn delete" type="button" data-delete-news-gallery-image="${image.id}" aria-label="Hapus foto galeri">HAPUS</button>
    </div>`).join(''):'<span class="password-hint">Foto galeri yang tersimpan akan tampil di sini.</span>';
  }
  function setNewsThumbnailPreview(src,status) {
    if(newsThumbnailPreviewUrl) URL.revokeObjectURL(newsThumbnailPreviewUrl);
    newsThumbnailPreviewUrl='';
    const preview=$('#newsThumbnailPreview');
    if(src) {
      preview.src=src;
      preview.hidden=false;
    } else {
      preview.removeAttribute('src');
      preview.hidden=true;
    }
    $('#newsThumbnailStatus').textContent=status;
  }
  function renderNews() {
    const categories=state.newsCategories||[];
    const selected=$('#newsCategory').value;
    $('#newsCategory').innerHTML='<option value="">Pilih kategori berita</option>'+categories.map(category=>
      `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
    if(categories.includes(selected)) $('#newsCategory').value=selected;
    const articles=Array.isArray(state.news)?state.news:[];
    $('#newsTable').innerHTML=articles.length?articles.map(article=>`<tr>
      <td><b>${escapeHtml(article.title)}</b>${article.is_featured?'<br><span class="news-admin-featured-label">BERITA UNGGULAN</span>':''}<br><span class="password-hint">${escapeHtml(fmtDate(String(article.published_at||article.updated_at||'').slice(0,10)))}</span></td>
      <td>${escapeHtml(article.category)}</td>
      <td><span class="news-admin-status ${article.status==='published'?'published':'draft'}">${article.status==='published'?'PUBLISHED':'DRAFT'}</span></td>
      <td>${Number(article.views)||0}</td>
      <td><div class="table-actions"><button class="mini-btn" type="button" data-edit-news="${article.id}">Edit</button>${article.status==='published'?`<a class="mini-btn" href="/berita/${encodeURIComponent(article.slug)}" target="_blank" rel="noopener noreferrer">Lihat</a>`:''}<button class="mini-btn delete" type="button" data-delete-news="${article.id}" data-news-title="${escapeHtml(article.title)}">Hapus</button></div></td>
    </tr>`).join(''):'<tr><td colspan="5">Belum ada berita. Gunakan formulir di atas untuk membuat berita pertama.</td></tr>';
  }
  function resetNewsForm() {
    $('#newsForm').reset();
    $('#newsArticleId').value='';
    $('#newsFormTitle').textContent='Tulis berita baru';
    $('#newsAuthor').value=state.username||'Admin IFL';
    $('#newsThumbnail').value='';
    $('#newsThumbnailRemove').hidden=true;
    $('#newsFeatured').checked=false;
    state.selectedNewsId=null;
    setNewsThumbnailPreview('','Belum ada thumbnail.');
    renderNewsGallery();
    msg('#newsMessage','');
  }
  function editNews(id) {
    const article=state.news.find(item=>item.id===Number(id));
    if(!article) return;
    $('#newsArticleId').value=article.id;
    $('#newsTitle').value=article.title;
    $('#newsCategory').value=article.category;
    $('#newsAuthor').value=article.author;
    $('#newsExcerpt').value=article.excerpt||'';
    $('#newsContent').value=article.content||'';
    $('#newsStatus').value=article.status;
    $('#newsFeatured').checked=Boolean(article.is_featured);
    $('#newsThumbnail').value='';
    $('#newsThumbnailRemove').hidden=!article.thumbnail;
    $('#newsFormTitle').textContent='Edit berita';
    state.selectedNewsId=article.id;
    setNewsThumbnailPreview(article.thumbnail?`/news-images/${encodeURIComponent(article.thumbnail)}`:'',
      article.thumbnail?'Thumbnail saat ini. Pilih file baru untuk menggantinya.':'Belum ada thumbnail.');
    renderNewsGallery(article.gallery||[]);
    activatePanel('newsPanel');
    $('#newsForm').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function renderTeamPlayers() {
    const teams=Array.isArray(state.teams)?state.teams:[];
    const query=String(state.teamSearch||'').trim().toLocaleLowerCase('id-ID');
    const normalize=value=>String(value||'').toLocaleLowerCase('id-ID');
    const matchesTeam=team=>!query||normalize(team.team_name).includes(query);
    const filteredTeams=teams.filter(matchesTeam);
    $('#adminTeamGrid').innerHTML=filteredTeams.length?filteredTeams.map(team=>{
      const unverified=(team.players||[]).filter(player=>!Number(player.verified)).length;
      const logo=team.logo_name
        ? `<img src="/team-logos/${encodeURIComponent(team.logo_name)}" alt="Logo ${escapeHtml(team.team_name)}">`
        : '<span class="admin-team-logo-empty">TIM</span>';
      const editAllowed=Number(team.player_edit_allowed)===1;
      return `<article class="admin-team-card">
        <button class="admin-team-edit-toggle${editAllowed?' is-active':''}" type="button" data-team-player-edit="${team.id}" data-allowed="${editAllowed?'true':'false'}" aria-pressed="${editAllowed}">
          ${editAllowed?'IZIN EDIT AKTIF':'IZIN EDIT'}
        </button>
        ${team.logo_name?`<a class="admin-team-logo-download" href="/api/admin/team-logos/${encodeURIComponent(team.logo_name)}/download" title="Unduh logo ${escapeHtml(team.team_name)}">UNDUH LOGO ↓</a>`:''}
        <button class="admin-team-card-main" type="button" data-open-team="${team.id}">
        <span class="admin-team-logo">${logo}</span>
        <span class="admin-team-card-info"><b>${escapeHtml(team.team_name)}</b><small>${escapeHtml(team.team_type === 'Klub' ? 'Club' : team.team_type === 'Sekolah' ? 'Student' : (team.team_type || 'Club'))} · Username ${escapeHtml(team.username)}</small></span>
        <span class="admin-team-counts"><b>${team.players.length} PEMAIN</b><b>${team.staff.length} STAF</b>${unverified?`<em>${unverified} BELUM VERIF</em>`:''}</span>
        <span class="admin-team-open">BUKA <b>↗</b></span>
        </button>
      </article>`;
    }).join(''):(teams.length
      ?'<p class="password-hint admin-team-search-empty">Nama tim tidak ditemukan.</p>'
      :'<p class="password-hint">Belum ada tim yang memiliki akun.</p>');
    renderSelectedTeam();
  }
  function renderTeamAccounts() {
    const teams=Array.isArray(state.teams)?state.teams:[];
    if(!teams.length){
      $('#adminTeamAccounts').innerHTML='<p class="password-hint">Belum ada akun peserta. Buat akun melalui formulir di atas.</p>';
      return;
    }
    const teamTypeLabel=team=>team.team_type==='Student'||team.team_type==='Sekolah'?'Student'
      :'Club';
    const renderCards=items=>items.map(team=>`
      <details class="admin-account-card">
        <summary class="admin-account-summary">
          <span class="admin-team-logo">${team.logo_name
            ? `<img src="/team-logos/${encodeURIComponent(team.logo_name)}" alt="Logo ${escapeHtml(team.team_name)}">`
            : `<span class="admin-team-logo-empty">${escapeHtml(team.team_name.trim().slice(0,2).toLocaleUpperCase('id-ID')||'T')}</span>`}</span>
          <span class="admin-team-card-info"><b>${escapeHtml(team.team_name)}</b><small>${escapeHtml(teamTypeLabel(team))} · Username ${escapeHtml(team.username)}</small></span>
          <span class="admin-team-counts"><b>${team.players.length} PEMAIN</b><b>${team.staff.length} STAF</b></span>
          <span class="admin-team-open">BUKA <b>↗</b></span>
        </summary>
        <div class="admin-account-details">
          <small class="password-hint">Akun dibuat ${escapeHtml(fmtDate(team.created_at?.slice(0,10)))}</small>
          ${team.logo_name?`<a class="mini-btn admin-account-logo-download" href="/api/admin/team-logos/${encodeURIComponent(team.logo_name)}/download">UNDUH LOGO TIM ↓</a>`:''}
          <form class="admin-account-form" data-team-username-form data-team-id="${team.id}">
            <div class="form-field"><label>USERNAME LOGIN</label><input name="username" value="${escapeHtml(team.username)}" required maxlength="254" autocomplete="off"></div>
            <button class="mini-btn" type="submit">SIMPAN USERNAME</button>
          </form>
          <form class="admin-account-form" data-team-reset-form data-team-id="${team.id}">
            <div class="form-field"><label>RESET PASSWORD</label><input name="password" type="password" required minlength="8" maxlength="200" autocomplete="new-password" placeholder="Password baru (min. 8 karakter)"></div>
            <button class="mini-btn delete" type="submit">RESET PASSWORD</button>
          </form>
          <button class="mini-btn delete" type="button" data-delete-team-account="${team.id}" data-team-name="${escapeHtml(team.team_name)}">HAPUS AKUN</button>
        </div>
      </details>`).join('');
    const clubTeams=teams.filter(team=>teamTypeLabel(team)==='Club')
      .sort((a,b)=>a.team_name.localeCompare(b.team_name,'id'));
    const studentTeams=teams.filter(team=>teamTypeLabel(team)==='Student')
      .sort((a,b)=>a.team_name.localeCompare(b.team_name,'id'));
    $('#adminTeamAccounts').innerHTML=`
      <section class="admin-account-category">
        <header class="admin-account-category-heading">
          <h3>CLUB</h3><span>${clubTeams.length} akun</span>
        </header>
        <div class="admin-account-category-grid">${clubTeams.length
          ?renderCards(clubTeams)
          :'<p class="password-hint">Belum ada akun peserta jenis Club.</p>'}</div>
      </section>
      <section class="admin-account-category">
        <header class="admin-account-category-heading">
          <h3>STUDENT</h3><span>${studentTeams.length} akun</span>
        </header>
        <div class="admin-account-category-grid">${studentTeams.length
          ?renderCards(studentTeams)
          :'<p class="password-hint">Belum ada akun peserta jenis Student.</p>'}</div>
      </section>`;
  }
  function renderSelectedTeam() {
    const team=(state.teams||[]).find(item=>item.id===state.selectedTeamId);
    const detail=$('#adminTeamDetail');
    if(!team){ detail.hidden=true; return; }
    detail.hidden=false;
    const logo=team.logo_name
      ? `<img src="/team-logos/${encodeURIComponent(team.logo_name)}" alt="Logo ${escapeHtml(team.team_name)}">`
      : '<span class="admin-team-logo-empty">TIM</span>';
    const teamType = team.team_type === 'Klub' ? 'Club' : team.team_type === 'Sekolah' ? 'Student' : (team.team_type || 'Club');
    $('#adminTeamDetailHeading').innerHTML=`<span class="admin-team-detail-logo">${logo}</span><div><p class="eyebrow">${escapeHtml(teamType)} · ACCOUNT TIM</p><h2>${escapeHtml(team.team_name)}</h2><small>Username ${escapeHtml(team.username)}</small>${team.logo_name?`<a class="admin-team-detail-logo-download" href="/api/admin/team-logos/${encodeURIComponent(team.logo_name)}/download">UNDUH LOGO ↓</a>`:''}</div>`;
    const query=String(state.playerSearch||'').trim().toLocaleLowerCase('id-ID');
    const normalize=value=>String(value||'').toLocaleLowerCase('id-ID');
    const players=!query?team.players:team.players.filter(player=>normalize(player.name).includes(query));
    const staff=team.staff;
    $('#adminTeamPlayerList').innerHTML=players.length?players.map(player=>{
      const verified=Boolean(Number(player.verified));
      const photo=player.photo_name
        ? `<img src="/api/admin/team-players/${player.id}/photo" alt="Foto ${escapeHtml(player.name)}">`
        : '<span>FOTO</span>';
      return `<article class="admin-roster-member">
        <span class="admin-roster-photo">${photo}</span>
        <span class="admin-roster-info"><b>#${escapeHtml(player.number)} ${escapeHtml(player.name)}</b><small>${escapeHtml(player.position||'Posisi belum diisi')}</small><small>${escapeHtml(player.birth_place||'Tempat lahir belum diisi')} · ${escapeHtml(fmtDate(player.birth_date))}</small><small>NIK ${escapeHtml(player.nik||'-')}</small></span>
        <b class="team-verification-badge${verified?' is-verified':''}">${verified?'TERVERIFIKASI':'BELUM VERIF'}</b>
        <div class="admin-roster-actions"><button class="mini-btn" type="button" data-verify-player="${player.id}" data-next-verification="${!verified}">${verified?'BATAL VERIF':'VERIFIKASI'}</button><button class="mini-btn" type="button" data-edit-team-player="${player.id}">EDIT</button><button class="mini-btn delete" type="button" data-delete-team-player="${player.id}" data-member-name="${escapeHtml(player.name)}">HAPUS</button></div>
      </article>`;
    }).join(''):(query
      ?'<p class="password-hint">Pemain tidak ditemukan pada tim ini.</p>'
      :'<p class="password-hint">Tim ini belum memiliki pemain.</p>');
    $('#adminTeamStaffList').innerHTML=staff.length?staff.map(member=>`
      <article class="admin-roster-member staff">
        ${member.photo_name
          ? `<span class="admin-roster-photo"><img src="/team-logos/${encodeURIComponent(member.photo_name)}" alt="Foto ${escapeHtml(member.name)}"></span>`
          : `<span class="admin-roster-avatar">${escapeHtml(String(member.name).trim().slice(0,1).toUpperCase())}</span>`}
        <span class="admin-roster-info"><b>${escapeHtml(member.name)}</b><small>${escapeHtml(member.role)} · ${escapeHtml(member.position)}</small></span>
        <div class="admin-roster-actions"><button class="mini-btn" type="button" data-edit-team-staff="${member.id}">EDIT</button><button class="mini-btn delete" type="button" data-delete-team-staff="${member.id}" data-member-name="${escapeHtml(member.name)}">HAPUS</button></div>
      </article>`).join(''):'<p class="password-hint">Tim ini belum memiliki pelatih atau ofisial.</p>';
  }
  function normalizeMatchRound(value) {
    return String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('id-ID').replace(/[^a-z0-9]+/g, '');
  }
  function getMatchStage(match) {
    if (match.phase === 'knockout') {
      return normalizeMatchRound(match.round_name).startsWith('playoff') ? 'playoff' : 'knockout';
    }
    return ['group', 'league'].includes(match.phase) ? match.phase : 'other';
  }
  function getMatchStageLabel(match) {
    const stage = getMatchStage(match);
    if (stage === 'playoff') return 'Fase playoff';
    if (stage === 'knockout') return 'Fase knockout';
    if (stage === 'group') return match.group_name ? `Grup ${match.group_name}` : 'Fase grup';
    return stage === 'league' ? 'Fase liga' : 'Lainnya';
  }
  function renderMatchTable() {
    const eventIds=[...new Set(state.matches.map(match=>match.event_id?String(match.event_id):'none'))]
      .sort((first,second)=>String(state.events.find(item=>String(item.id)===first)?.title||'Tanpa event').localeCompare(
        String(state.events.find(item=>String(item.id)===second)?.title||'Tanpa event'),'id'));
    const eventOptions=[{value:'all',label:'Semua event'},...eventIds.map(value=>({
      value,label:value==='none'?'Tanpa event':state.events.find(item=>String(item.id)===value)?.title||'Event'
    }))];
    if(!eventOptions.some(option=>option.value===matchFilters.event)) matchFilters.event='all';
    const byEvent=state.matches.filter(match=>matchFilters.event==='all'||
      (matchFilters.event==='none'?!match.event_id:String(match.event_id)===matchFilters.event));
    const categories=[...new Set(byEvent.map(match=>match.event_category).filter(Boolean))]
      .sort((first,second)=>first.localeCompare(second,'id'));
    const categoryOptions=[{value:'all',label:'Semua kategori'},...categories.map(value=>({value,label:value}))];
    if(!categoryOptions.some(option=>option.value===matchFilters.category)) matchFilters.category='all';
    const byCategory=byEvent.filter(match=>matchFilters.category==='all'||match.event_category===matchFilters.category);
    const stageOptions=[
      {value:'all',label:'Semua fase'},
      {value:'playoff',label:'Playoff'},
      {value:'knockout',label:'Knockout'},
      {value:'group',label:'Grup'},
      {value:'league',label:'Liga'},
      {value:'other',label:'Lainnya'}
    ];
    if(!stageOptions.some(option=>option.value===matchFilters.stage)) matchFilters.stage='all';
    const byStage=byCategory.filter(match=>matchFilters.stage==='all'||getMatchStage(match)===matchFilters.stage);
    const dates=[...new Set(byStage.map(match=>match.match_date).filter(Boolean))].sort();
    const dateOptions=[{value:'all',label:'Semua tanggal'},...dates.map(value=>({value,label:fmtDate(value)}))];
    if(!dateOptions.some(option=>option.value===matchFilters.date)) matchFilters.date='all';
    for(const [type,options,selected] of [
      ['event',eventOptions,matchFilters.event],
      ['category',categoryOptions,matchFilters.category],
      ['stage',stageOptions,matchFilters.stage],
      ['date',dateOptions,matchFilters.date]
    ]) {
      const nav=$(`#match${type[0].toUpperCase()+type.slice(1)}Nav`);
      nav.innerHTML=options.map(option=>`<button class="admin-match-filter-tab${option.value===selected?' active':''}" type="button" data-match-filter="${type}" data-filter-value="${escapeHtml(option.value)}" aria-pressed="${option.value===selected}">${escapeHtml(option.label)}</button>`).join('');
    }
    const teamQuery=$('#matchTeamSearch').value.trim().toLocaleLowerCase('id-ID');
    const filtered=byStage.filter(match=>
      (matchFilters.date==='all'||match.match_date===matchFilters.date) &&
      (!teamQuery||`${match.home_team} ${match.away_team}`.toLocaleLowerCase('id-ID').includes(teamQuery)))
      .sort((first,second)=>(first.match_date+first.match_time).localeCompare(second.match_date+second.match_time));
    $('#matchFilterSummary').textContent=`${filtered.length} pertandingan ditampilkan`;
    $('#matchesTable').innerHTML=filtered.length ? filtered.map(m=>`<tr><td>${escapeHtml(fmtDate(m.match_date))}<br>${escapeHtml(m.match_time || '—')}</td><td><b>${escapeHtml(m.home_team)} vs ${escapeHtml(m.away_team)}</b><br><span style="color:#918978">${escapeHtml(m.event_title || 'Tanpa event')}${m.event_category?` · ${escapeHtml(m.event_category)}`:''} · ${escapeHtml(getMatchStageLabel(m))}${m.round_name?` · ${escapeHtml(m.round_name)}`:''}</span></td><td>${m.home_score==null?'—':Number(m.home_score)} : ${m.away_score==null?'—':Number(m.away_score)}${m.home_penalty_score==null?'':`<br><small>Penalti ${Number(m.home_penalty_score)} : ${Number(m.away_penalty_score)}</small>`}</td><td>${escapeHtml(m.status)}</td><td><div class="table-actions"><button class="mini-btn" data-edit-match="${m.id}">Edit</button>${m.generated_bracket?'':'<button class="mini-btn delete" data-delete-match="'+m.id+'">Hapus</button>'}</div></td></tr>`).join('') : `<tr><td colspan="5">${teamQuery?'Tidak ada pertandingan dengan nama tim yang cocok.':'Tidak ada pertandingan pada filter yang dipilih.'}</td></tr>`;
  }
  function fillSettings() {
    const s=state.settings;
    $('#settingName').value=s.contact_name||''; $('#settingPhone').value=s.contact_phone||''; $('#settingPhone2').value=s.contact_phone_2||''; $('#settingEmail').value=s.contact_email||''; $('#settingVenue').value=s.venue||''; $('#settingAbout').value=s.about||'';
  }
  function fillEventOptions(selected='',homeTeam,awayTeam) {
    const currentHome=homeTeam===undefined?getMatchTeamName('home'):homeTeam;
    const currentAway=awayTeam===undefined?getMatchTeamName('away'):awayTeam;
    $('#matchEvent').innerHTML='<option value="">Tanpa event khusus</option>'+state.events.map(e=>`<option value="${e.id}">${escapeHtml(e.title)}</option>`).join('');
    if(selected) $('#matchEvent').value=String(selected);
    fillMatchCategoryOptions(selected);
    fillMatchTeamOptions(selected,currentHome,currentAway);
    fillManOfMatch();
  }
  function getMatchTeamName(side) {
    const select=$(`#${side}TeamSelect`);
    const historicalTeam=!select.hidden?select.selectedOptions[0]?.dataset.historyTeam:'';
    if(historicalTeam) return historicalTeam;
    const teamId=getMatchEventTeamId(side);
    const participant=teamId&&state.event_teams.find(team=>team.id===teamId);
    return participant?participant.team_name:$(`#${side}Team`).value.trim();
  }
  function normalizeMatchTeamName(teamName) {
    return String(teamName||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID');
  }
  function previousManualMatchTeams(eventId,category,registeredTeams) {
    const registeredNames=new Set(registeredTeams.map(team=>normalizeMatchTeamName(team.team_name)));
    const previousTeams=new Map();
    const matches=state.matches.filter(match=>
      Number(match.event_id||0)===Number(eventId||0)&&(match.event_category||'')===category)
      .sort((first,second)=>
        String(first.match_date||'').localeCompare(String(second.match_date||''))||
        String(first.match_time||'').localeCompare(String(second.match_time||''))||
        Number(first.id)-Number(second.id));
    for(const match of matches) {
      for(const side of ['home','away']) {
        if(Number(match[`${side}_event_team_id`]||0)) continue;
        const name=String(match[`${side}_team`]||'').trim().replace(/\s+/g,' ');
        const key=normalizeMatchTeamName(name);
        if(!key||registeredNames.has(key)) continue;
        const previous=previousTeams.get(key);
        previousTeams.set(key,{
          name,
          logo:match[`${side}_logo`]||previous?.logo||null
        });
      }
    }
    return [...previousTeams.values()].sort((first,second)=>first.name.localeCompare(second.name,'id'));
  }
  function getMatchEventTeamId(side) {
    const select=$(`#${side}TeamSelect`);
    return !select.hidden&&/^\d+$/.test(select.value)?Number(select.value):null;
  }
  function updateTeamLogoPreview(side, teamName) {
    const eventId=Number($('#matchEvent').value);
    const teamId=getMatchEventTeamId(side);
    const matchingTeams=state.event_teams.filter(item=>item.event_id===eventId &&
      item.event_category===$('#matchCategory').value&&
      item.team_name.trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID')===
      String(teamName||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID'));
    const participant=teamId
      ? state.event_teams.find(item=>item.id===teamId)
      : matchingTeams.length===1?matchingTeams[0]:null;
    if(participant) {
      showLogo(side,participant.logo_name,null,false);
      return;
    }
    const manualTeam=previousManualMatchTeams(eventId,$('#matchCategory').value,matchingTeams)
      .find(item=>normalizeMatchTeamName(item.name)===normalizeMatchTeamName(teamName));
    if(manualTeam?.logo) {
      showLogo(side,manualTeam.logo,null,true);
      return;
    }
    const existing=state.matches.find(match=>match.id===Number($('#matchId').value));
    const sameExistingTeam=existing?.event_id===eventId&&
      existing[`${side}_team`].trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID')===
      String(teamName||'').trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID');
    showLogo(side,sameExistingTeam?existing[`${side}_logo`]:null,null,true);
  }
  function fillMatchTeamOptions(eventId='',homeTeam='',awayTeam='',homeTeamId,awayTeamId) {
    const category=$('#matchCategory').value;
    const teams=state.event_teams.filter(team=>team.event_id===Number(eventId) &&
      team.event_category===category);
    const manualTeams=previousManualMatchTeams(eventId,category,teams);
    for(const side of ['home','away']) {
      const select=$(`#${side}TeamSelect`);
      const input=$(`#${side}Team`);
      const selectedTeam=side==='home'?homeTeam:awayTeam;
      const selectedTeamId=side==='home'?homeTeamId:awayTeamId;
      if(!teams.length&&!manualTeams.length) {
        select.hidden=true;
        select.disabled=true;
        input.hidden=false;
        input.required=true;
        input.value=selectedTeam;
        updateTeamLogoPreview(side,input.value);
        continue;
      }
      select.hidden=false;
      select.disabled=false;
      select.required=true;
      select.innerHTML='<option value="">Pilih peserta event</option>'+
        teams.map(team=>{
          const duplicate=teams.some(candidate=>candidate.id!==team.id&&
            candidate.team_name.trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID')===
            team.team_name.trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID'));
          return `<option value="${team.id}">${escapeHtml(team.team_name)}${duplicate?` · Peserta #${team.id}`:''}</option>`;
        }).join('')+
        (manualTeams.length?`<optgroup label="Tim manual sebelumnya">${manualTeams.map((team,index)=>
          `<option value="__history_${index}__" data-history-team="${escapeHtml(team.name)}" data-history-logo="${escapeHtml(team.logo||'')}">${escapeHtml(team.name)}${team.logo?' · Logo tersimpan':''}</option>`
        ).join('')}</optgroup>`:'')+
        '<option value="__manual__">Input tim manual…</option>';
      const normalizedSelectedTeam=normalizeMatchTeamName(selectedTeam);
      const namedParticipants=teams.filter(team=>normalizeMatchTeamName(team.team_name)===normalizedSelectedTeam);
      const participant=selectedTeamId
        ? teams.find(team=>team.id===Number(selectedTeamId))
        : namedParticipants.length===1?namedParticipants[0]:null;
      const historicalTeamIndex=manualTeams.findIndex(team=>normalizeMatchTeamName(team.name)===normalizedSelectedTeam);
      if(participant) {
        select.value=String(participant.id);
        input.value=participant.team_name;
        input.hidden=true;
        input.required=false;
      } else if(selectedTeam&&historicalTeamIndex>=0) {
        select.value=`__history_${historicalTeamIndex}__`;
        input.value=manualTeams[historicalTeamIndex].name;
        input.hidden=true;
        input.required=false;
      } else if(!selectedTeam) {
        select.value='';
        input.value='';
        input.hidden=true;
        input.required=false;
      } else {
        select.value='__manual__';
        input.value=selectedTeam;
        input.hidden=false;
        input.required=true;
      }
      updateTeamLogoPreview(side,selectedTeam);
    }
  }
  function fillMatchCategoryOptions(eventId='',selected='') {
    const event=state.events.find(item=>item.id===Number(eventId));
    const categories=event?.categories||[];
    $('#matchCategory').innerHTML=`<option value="">${event?'Tanpa kategori':'Pilih event terlebih dahulu'}</option>`+categories.map(category=>`<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
    $('#matchCategory').disabled=!event||!categories.length;
    if(selected) $('#matchCategory').value=selected;
  }
  function readCategoryBirthYearMinimums() {
    const rules={...eventCategoryBirthYearMinimums};
    $('#eventCategoryBirthYearRules').querySelectorAll('[data-category-birth-year-rule]').forEach(rule=>{
      const category=rule.dataset.categoryBirthYearRule;
      const min=rule.querySelector('[data-category-birth-year-min]')?.value;
      const max=rule.querySelector('[data-category-birth-year-max]')?.value;
      if(min && max) rules[category]={min:Number(min),max:Number(max)};
      else if(min) rules[category]=Number(min);
      else if(max) rules[category]={min:null,max:Number(max)};
      else delete rules[category];
    });
    return rules;
  }
  function renderCategoryBirthYearRules() {
    const existingRules=readCategoryBirthYearMinimums();
    const categories=[...new Set($('#eventCategories').value.split(/[,\n]/).map(value=>value.trim()).filter(Boolean))];
    eventCategoryBirthYearMinimums={};
    const currentYear=new Date().getFullYear();
    $('#eventCategoryBirthYearRules').innerHTML=categories.length?categories.map((category,index)=>{
      const ruleKey=Object.keys(existingRules).find(name=>name.toLocaleLowerCase('id-ID')===category.toLocaleLowerCase('id-ID'));
      const rawRule=ruleKey?existingRules[ruleKey]:null;
      const rule=typeof rawRule==='object'&&rawRule!==null?rawRule:{min:rawRule||null,max:null};
      const min=rule.min||rule.minimum||'';
      const max=rule.max||rule.maximum||'';
      if(min||max) eventCategoryBirthYearMinimums[category]=typeof rawRule==='object'&&rawRule!==null?rawRule:(min||null);
      return `<div class="event-birth-year-rule">
        <label>${escapeHtml(category)} · BATAS TAHUN LAHIR</label>
        <div data-category-birth-year-rule="${escapeHtml(category)}">
          <input id="eventBirthYearMinimum${index}" data-category-birth-year-min type="number" min="1900" max="${currentYear}" step="1" value="${escapeHtml(min)}" placeholder="Minimal">
          <input id="eventBirthYearMaximum${index}" data-category-birth-year-max type="number" min="1900" max="${currentYear}" step="1" value="${escapeHtml(max)}" placeholder="Maksimal">
        </div>
      </div>`;
    }).join(''):'<p class="event-birth-year-empty">Tambahkan kategori di atas untuk mengatur batas tahun lahir.</p>';
  }
  function collectCategoryBirthYearMinimums() {
    const rules={};
    $('#eventCategoryBirthYearRules').querySelectorAll('[data-category-birth-year-rule]').forEach(rule=>{
      const min=rule.querySelector('[data-category-birth-year-min]')?.value;
      const max=rule.querySelector('[data-category-birth-year-max]')?.value;
      if(min && max) rules[rule.dataset.categoryBirthYearRule]={min:Number(min),max:Number(max)};
      else if(min) rules[rule.dataset.categoryBirthYearRule]=Number(min);
      else if(max) rules[rule.dataset.categoryBirthYearRule]={min:null,max:Number(max)};
    });
    return rules;
  }
  function resetEventForm() {
    $('#eventForm').reset(); $('#eventId').value=''; eventCategoryBirthYearMinimums={}; renderCategoryBirthYearRules(); $('#eventFormTitle').textContent='Tambah event baru'; $('#cancelEventEdit').hidden=true; msg('#eventMessage','');
  }
  async function downloadPlayerNames(eventId, button) {
    button.disabled=true;
    msg('#eventExportMessage','Menyiapkan Excel daftar nama pemain...');
    try {
      const response=await fetch(`/api/admin/events/${eventId}/player-names/export`,{credentials:'same-origin'});
      if(!response.ok) {
        let result={};
        try { result=await response.json(); } catch {}
        throw new Error(result.error||`Ekspor gagal (HTTP ${response.status}).`);
      }
      const disposition=response.headers.get('content-disposition')||'';
      const filename=disposition.match(/filename="([^"]+)"/i)?.[1]||`nama-pemain-event-${eventId}.xlsx`;
      const downloadUrl=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');
      link.href=downloadUrl; link.download=filename; document.body.append(link); link.click(); link.remove();
      setTimeout(()=>URL.revokeObjectURL(downloadUrl),1000);
      msg('#eventExportMessage','File Excel daftar nama pemain berhasil diunduh.');
    } catch(error) {
      msg('#eventExportMessage',error.message,true);
    } finally {
      button.disabled=false;
    }
  }
  async function downloadMatchCardReport(button) {
    button.disabled=true;
    msg('#matchExportMessage','Menyiapkan Excel catatan pertandingan...');
    try {
      const response=await fetch('/api/admin/matches/cards/export',{credentials:'same-origin'});
      if(!response.ok) {
        let result={};
        try { result=await response.json(); } catch {}
        throw new Error(result.error||`Ekspor gagal (HTTP ${response.status}).`);
      }
      const disposition=response.headers.get('content-disposition')||'';
      const filename=disposition.match(/filename="([^"]+)"/i)?.[1]||'catatan-gol-dan-kartu.xlsx';
      const downloadUrl=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');
      link.href=downloadUrl; link.download=filename; document.body.append(link); link.click(); link.remove();
      setTimeout(()=>URL.revokeObjectURL(downloadUrl),1000);
      msg('#matchExportMessage','Excel catatan pertandingan berhasil diunduh.');
    } catch(error) {
      msg('#matchExportMessage',error.message,true);
    } finally {
      button.disabled=false;
    }
  }
  function resetMatchForm() {
    $('#matchForm').reset(); $('#matchId').value=''; $('#matchFormTitle').textContent='Tambah pertandingan'; $('#cancelMatchEdit').hidden=true; ['home','away'].forEach(side=>showLogo(side,''));
    ['matchEvent','matchCategory','homeTeam','awayTeam','homeTeamSelect','awayTeamSelect','matchPhase','matchRound'].forEach(id=>{ $(`#${id}`).disabled=false; });
    fillMatchTeamOptions($('#matchEvent').value);
    fillScorers('home');
    fillScorers('away');
    fillCards('home');
    fillCards('away');
    fillManOfMatch();
    $('#generatedMatchNote').hidden=true;
    $('#matchEditContext').textContent='Pilih pertandingan pada daftar fase Playoff atau Knockout di atas untuk mengatur jadwal, skor, dan pencetak gol.';
    msg('#matchMessage','');
  }
  function showLogo(side, filename, selectedFile, canRemove=true) {
    if(logoPreviewUrls[side]) URL.revokeObjectURL(logoPreviewUrls[side]);
    logoPreviewUrls[side]='';
    const preview=$(`#${side}LogoPreview`), status=$(`#${side}LogoStatus`), remove=$(`#${side}LogoRemoveWrap`), checkbox=$(`#${side}LogoRemove`);
    if(selectedFile) {
      logoPreviewUrls[side]=URL.createObjectURL(selectedFile);
      preview.src=logoPreviewUrls[side]; preview.hidden=false; status.textContent=`Logo baru: ${selectedFile.name}`; remove.hidden=true; checkbox.checked=false;
    } else if(filename) {
      preview.src=`/team-logos/${encodeURIComponent(filename)}`; preview.hidden=false; status.textContent=canRemove?'Logo tersimpan':'Logo peserta event terpasang otomatis'; remove.hidden=!canRemove; checkbox.checked=false;
    } else {
      preview.removeAttribute('src'); preview.hidden=true; status.textContent='Belum ada logo.'; remove.hidden=true; checkbox.checked=false;
    }
  }
  function editEvent(id) {
    const e=state.events.find(x=>x.id===Number(id)); if(!e) return;
    $('#eventId').value=e.id; $('#eventTitle').value=e.title; $('#eventCategory').value=e.category; $('#eventStatus').value=e.status; $('#eventStart').value=e.start_date; $('#eventEnd').value=e.end_date||''; $('#eventLocation').value=e.location; $('#eventDescription').value=e.description;
    $('#eventMaxPlayers').value=e.max_players_per_team||30;
    $('#eventCategories').value=(e.categories||[]).join('\n');
    eventCategoryBirthYearMinimums=e.category_birth_year_minimums||{}; $('#eventCategoryBirthYearRules').innerHTML=''; renderCategoryBirthYearRules();
    $('#eventFormTitle').textContent='Edit event'; $('#cancelEventEdit').hidden=false; activatePanel('eventsPanel'); $('#eventForm').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function editMatch(id) {
    const m=state.matches.find(x=>x.id===Number(id)); if(!m) return;
    const stage=m.phase==='knockout'&&normalizeMatchRound(m.round_name).startsWith('playoff')?'playoff':m.phase||'other';
    $('#matchId').value=m.id; fillEventOptions(m.event_id); fillMatchCategoryOptions(m.event_id,m.event_category); fillMatchTeamOptions(m.event_id,m.home_team,m.away_team,m.home_event_team_id,m.away_event_team_id); $('#matchDate').value=m.match_date; $('#matchTime').value=m.match_time||''; $('#homeScore').value=m.home_score??''; $('#awayScore').value=m.away_score??''; $('#homePenaltyScore').value=m.home_penalty_score??''; $('#awayPenaltyScore').value=m.away_penalty_score??''; $('#matchVenue').value=m.venue||''; $('#matchStatus').value=m.status||'Terjadwal'; $('#matchRound').value=m.round_name||''; $('#matchPhase').value=stage;
    const generated=Boolean(m.generated_bracket);
    ['matchEvent','matchCategory','homeTeam','awayTeam','homeTeamSelect','awayTeamSelect','matchPhase','matchRound'].forEach(id=>{ $(`#${id}`).disabled=generated; });
    $('#generatedMatchNote').hidden=!generated;
    $('#matchEditContext').textContent=`Mengedit ${m.round_name||'pertandingan'}: ${m.home_team} vs ${m.away_team}. Isi tanggal, jam, skor, dan pencetak gol; pemenang akan masuk ke babak selanjutnya setelah status selesai.`;
    updateTeamLogoPreview('home',m.home_team); updateTeamLogoPreview('away',m.away_team);
    fillScorers('home',m.scorers?.home||[]);
    fillScorers('away',m.scorers?.away||[]);
    fillCards('home',m.cards?.home||[]);
    fillCards('away',m.cards?.away||[]);
    fillManOfMatch(m.man_of_match?.player_id||'');
    $('#matchFormTitle').textContent='Edit pertandingan'; $('#cancelMatchEdit').hidden=false; activatePanel('matchesPanel'); $('#matchForm').scrollIntoView({behavior:'smooth',block:'start'});
  }
  function activatePanel(id) {
    $$('.admin-tab').forEach(b=>b.classList.toggle('active',b.dataset.panel===id));
    $$('.admin-panel').forEach(p=>p.classList.toggle('active',p.id===id));
  }
  $('#loginForm').addEventListener('submit',async e=>{
    e.preventDefault(); msg('#loginMessage','Memverifikasi...');
    try { const s=await api('/api/login',{method:'POST',body:json({username:$('#username').value,password:$('#password').value})}); $('#password').value=''; showDashboard(s.username); await refreshData(); }
    catch(err){msg('#loginMessage',err.message,true);}
  });
  $('#logoutBtn').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST'});}catch{} showLogin('Anda sudah keluar.');});
  $$('.admin-tab').forEach(b=>b.addEventListener('click',()=>activatePanel(b.dataset.panel)));
  $('#standingsEvent').addEventListener('change',fillStandingsAdminOptions);
  $('#standingsCategory').addEventListener('change',renderStandingsAdminPreview);
  $('#playoffFixtureSetup').addEventListener('click',async event=>{
    const editButton=event.target.closest('[data-edit-playoff-match]');
    if(editButton) {
      editMatch(editButton.dataset.editPlayoffMatch);
      return;
    }
    const prepareButton=event.target.closest('#preparePlayoffMatches');
    if(prepareButton) {
      const eventId=Number($('#standingsEvent').value);
      const category=$('#standingsCategory').value;
      prepareButton.disabled=true;
      msg('#playoffFixtureMessage','Menyiapkan pertandingan playoff dan knockout...');
      try {
        const result=await api(`/api/admin/events/${eventId}/prepare-playoff-matches`,{
          method:'POST',
          body:json({event_category:category})
        });
        await refreshData();
        const message=result.created
          ?`${result.created} pertandingan dibuat; ${result.existing} sudah tersedia. Gunakan tombol Edit pada daftar Playoff atau Knockout untuk mengatur jadwal dan hasil.`
          :'Semua pertandingan sudah tersedia. Gunakan tombol Edit pada daftar Playoff atau Knockout untuk mengatur jadwal dan hasil.';
        msg('#playoffFixtureMessage',message);
      } catch(error) {
        msg('#playoffFixtureMessage',error.message,true);
        const currentButton=$('#preparePlayoffMatches');
        if(currentButton) currentButton.disabled=false;
      }
      return;
    }
  });
  $('#standingsAdminControls').addEventListener('click',async event=>{
    const button=event.target.closest('[data-standings-status]');
    if(!button) return;
    const eventId=Number($('#standingsEvent').value);
    const category=$('#standingsCategory').value;
    if(!eventId||!category) {
      msg('#standingsAdminMessage','Pilih event dan kategori terlebih dahulu.',true);
      return;
    }
    const status=button.dataset.standingsStatus;
    const buttons=$$('#standingsAdminControls [data-standings-status]');
    buttons.forEach(item=>item.disabled=true);
    msg('#standingsAdminMessage',status==='published'?'Mempublikasikan klasemen...':'Menyimpan klasemen sebagai draf...');
    try {
      await api('/api/admin/standings',{
        method:'PUT',
        body:json({event_id:eventId,event_category:category,status})
      });
      await refreshData();
      msg('#standingsAdminMessage',status==='published'
        ?'Klasemen berhasil dipublikasikan pada halaman event.'
        :'Klasemen tersimpan sebagai draf dan tidak ditampilkan pada halaman event.');
    } catch(error) {
      msg('#standingsAdminMessage',error.message,true);
    } finally {
      buttons.forEach(item=>item.disabled=false);
    }
  });
  $('#teamAccountCreateForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const button=$('button[form="teamAccountCreateForm"]');
    button.disabled=true;
    msg('#teamAccountCreateMessage','Membuat akun peserta...');
    try {
      const result=await api('/api/admin/teams',{
        method:'POST',
        body:json({
          team_name:$('#accountTeamName').value,
          team_type:$('#accountTeamType').value,
          username:$('#accountUsername').value,
          password:$('#accountPassword').value
        })
      });
      form.reset();
      await refreshData();
      msg('#teamAccountCreateMessage',`Akun ${result.team.team_name} berhasil dibuat. Sampaikan username dan password awal secara aman kepada peserta.`);
    } catch(error) {
      msg('#teamAccountCreateMessage',error.message,true);
    } finally {
      button.disabled=false;
    }
  });
  $('#adminTeamAccounts').addEventListener('submit',async event=>{
    const usernameForm=event.target.closest('[data-team-username-form]');
    const resetForm=event.target.closest('[data-team-reset-form]');
    if(!usernameForm&&!resetForm) return;
    event.preventDefault();
    const form=usernameForm||resetForm;
    const button=form.querySelector('button[type="submit"]');
    if(resetForm&&!confirm('Reset password akun ini? Pemilik akun dan semua sesi aktif akan dikeluarkan. Password lama tidak dapat dipulihkan.')) return;
    button.disabled=true;
    try {
      if(usernameForm) {
        await api(`/api/admin/teams/${usernameForm.dataset.teamId}/username`,{
          method:'PUT',
          body:json({username:usernameForm.elements.username.value})
        });
      } else {
        await api(`/api/admin/teams/${resetForm.dataset.teamId}/reset-password`,{
          method:'POST',
          body:json({password:resetForm.elements.password.value})
        });
      }
      await refreshData();
      msg('#teamAccountMessage',usernameForm?'Username akun berhasil diperbarui.':'Password berhasil direset. Berikan password baru secara aman kepada peserta.');
    } catch(error) {
      msg('#teamAccountMessage',error.message,true);
      button.disabled=false;
    }
  });
  $('#adminTeamAccounts').addEventListener('click',async event=>{
    const deleteButton=event.target.closest('[data-delete-team-account]');
    if(!deleteButton) return;
    const teamName=deleteButton.dataset.teamName;
    if(!confirm(`Hapus akun tim ${teamName}? Semua pemain, staf, pendaftaran, dan akses login tim ini akan dihapus permanen.`)) return;
    deleteButton.disabled=true;
    try {
      await api(`/api/admin/teams/${deleteButton.dataset.deleteTeamAccount}`,{method:'DELETE'});
      await refreshData();
      msg('#teamAccountMessage',`Akun tim ${teamName} berhasil dihapus.`);
    } catch(error) {
      msg('#teamAccountMessage',error.message,true);
      deleteButton.disabled=false;
    }
  });
  $('#votingConfigForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const button=$('#votingConfigForm button[type="submit"]');
    const file=$('#votingQrisFile').files[0];
    if(file&&file.size>2*1024*1024) { msg('#votingConfigMessage','Ukuran gambar QRIS maksimal 2 MB.',true); return; }
    button.disabled=true;
    msg('#votingConfigMessage','Menyimpan pengaturan pembayaran...');
    try {
      await api('/api/admin/voting/config',{method:'PUT',body:json({qris_instructions:$('#votingQrisInstructions').value})});
      if(file) {
        await api('/api/admin/voting/qris',{
          method:'PUT',
          body:await file.arrayBuffer(),
          headers:{'Content-Type':file.type}
        });
      }
      $('#votingQrisFile').value='';
      await refreshData();
      msg('#votingConfigMessage','Pengaturan QRIS berhasil disimpan.');
    } catch(error) {
      msg('#votingConfigMessage',error.message,true);
    } finally {
      button.disabled=false;
    }
  });
  $('#removeVotingQris').addEventListener('click',async()=>{
    if(!confirm('Hapus QRIS? Pengguna tidak dapat membeli voucher sampai QRIS baru diunggah.')) return;
    try {
      await api('/api/admin/voting/qris',{method:'DELETE'});
      await refreshData();
      msg('#votingConfigMessage','QRIS berhasil dihapus.');
    } catch(error) {
      msg('#votingConfigMessage',error.message,true);
    }
  });
  $('#votingManualPointsForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const voterId=Number($('#votingManualVoter').value);
    const deltaPoints=Number($('#votingManualPoints').value);
    const description=$('#votingManualNote').value.trim();
    if(!voterId || !Number.isInteger(deltaPoints) || deltaPoints <= 0) {
      msg('#votingManualPointsMessage','Pilih pemilih dan masukkan jumlah poin yang valid.',true); return;
    }
    try {
      await api('/api/admin/voting/points',{method:'POST',body:json({voter_id:voterId,delta_points:deltaPoints,description})});
      $('#votingManualPointsForm').reset();
      await refreshData();
      msg('#votingManualPointsMessage',`Poin berhasil ditambahkan ke akun pemilih.`);
    } catch(error) {
      msg('#votingManualPointsMessage',error.message,true);
    }
  });
  $('#votingCategoriesTable').addEventListener('click',async event=>{
    const button=event.target.closest('[data-voting-category]');
    if(!button) return;
    button.disabled=true;
    try {
      await api('/api/admin/voting/categories',{
        method:'PUT',
        body:json({
          event_id:Number(button.dataset.votingCategory),
          event_category:button.dataset.votingName,
          is_open:button.dataset.nextOpen==='true'
        })
      });
      await refreshData();
      msg('#votingCategoryMessage',button.dataset.nextOpen==='true'?'Voting kategori berhasil dibuka.':'Voting kategori berhasil ditutup.');
    } catch(error) {
      button.disabled=false;
      msg('#votingCategoryMessage',error.message,true);
    }
  });
  $('#votingPaymentAccounts').addEventListener('click',event=>{
    const button=event.target.closest('[data-voting-payment-account]');
    if(!button) return;
    state.selectedVotingVoterId=Number(button.dataset.votingPaymentAccount);
    renderVoting();
  });
  $('#backToVotingPaymentAccounts').addEventListener('click',()=>{
    state.selectedVotingVoterId=null;
    renderVoting();
  });
  $('#votingPaymentsTable').addEventListener('click',async event=>{
    const button=event.target.closest('[data-voting-payment]');
    if(!button||button.disabled) return;
    const decision=button.dataset.votingDecision;
    const confirmation=decision==='approved'
      ? 'Bukti pembayaran sudah cocok dan valid? Poin akan langsung masuk ke saldo pemilih.'
      : 'Tolak transaksi voucher ini?';
    if(!confirm(confirmation)) return;
    button.disabled=true;
    try {
      await api(`/api/admin/voting/payments/${button.dataset.votingPayment}/review`,{
        method:'PUT',
        body:json({status:decision})
      });
      await refreshData();
      msg('#votingPaymentMessage',decision==='approved'?'Pembayaran diverifikasi dan poin sudah ditambahkan.':'Transaksi berhasil ditolak.');
    } catch(error) {
      button.disabled=false;
      msg('#votingPaymentMessage',error.message,true);
    }
  });
  $('#eventForm').addEventListener('submit',async e=>{
    e.preventDefault(); const id=$('#eventId').value;
    const categories=$('#eventCategories').value.split(/[,\n]/).map(value=>value.trim()).filter(Boolean);
    const data={title:$('#eventTitle').value,category:$('#eventCategory').value,categories,category_birth_year_minimums:collectCategoryBirthYearMinimums(),max_players_per_team:Number($('#eventMaxPlayers').value),status:$('#eventStatus').value,start_date:$('#eventStart').value,end_date:$('#eventEnd').value,location:$('#eventLocation').value,description:$('#eventDescription').value};
    try { await api(id?`/api/admin/events/${id}`:'/api/admin/events',{method:id?'PUT':'POST',body:json(data)}); resetEventForm(); await refreshData(); msg('#eventMessage','Event berhasil disimpan.'); }
    catch(err){msg('#eventMessage',err.message,true);}
  });
  $('#eventCategories').addEventListener('input',renderCategoryBirthYearRules);
  renderCategoryBirthYearRules();
  $('#cancelEventEdit').addEventListener('click',resetEventForm);
  $('#matchForm').addEventListener('submit',async e=>{
    e.preventDefault(); const id=$('#matchId').value;
    let status=$('#matchStatus').value;
    if(status==='Terjadwal' && $('#homeScore').value!=='' && $('#awayScore').value!=='') status='Selesai';
    let scorers;
    let cards;
    try {
      scorers={home:collectScorers('home'),away:collectScorers('away')};
      cards={home:collectCards('home'),away:collectCards('away')};
    }
    catch(error) { msg('#matchMessage',error.message,true); return; }
    const selectedPhase=$('#matchPhase').value;
    const roundName=$('#matchRound').value.trim()||(selectedPhase==='playoff'?'Playoff':selectedPhase==='knockout'?'Babak Knockout':'');
    const data={event_id:$('#matchEvent').value||null,event_category:$('#matchCategory').value,match_date:$('#matchDate').value,match_time:$('#matchTime').value,home_team:getMatchTeamName('home'),away_team:getMatchTeamName('away'),home_event_team_id:getMatchEventTeamId('home'),away_event_team_id:getMatchEventTeamId('away'),home_score:$('#homeScore').value,away_score:$('#awayScore').value,home_penalty_score:$('#homePenaltyScore').value,away_penalty_score:$('#awayPenaltyScore').value,venue:$('#matchVenue').value,status,round_name:roundName,phase:selectedPhase==='playoff'?'knockout':selectedPhase,group_name:'',scorers,cards,man_of_the_match_player_id:$('#matchManOfMatch').value||null};
    let savedId=id;
    try {
      const result=await api(id?`/api/admin/matches/${id}`:'/api/admin/matches',{method:id?'PUT':'POST',body:json(data)});
      savedId=id||String(result.id);
      $('#matchId').value=savedId;
      for(const side of ['home','away']) {
        const file=$(`#${side}Logo`).files[0];
        if(file) {
          await api(`/api/admin/matches/${savedId}/logos/${side}`,{
            method:'PUT',
            body:await file.arrayBuffer(),
            headers:{'Content-Type':file.type}
          });
        } else if($(`#${side}LogoRemove`).checked) {
          await api(`/api/admin/matches/${savedId}/logos/${side}`,{method:'DELETE'});
        }
      }
      await refreshData();
      resetMatchForm();
      msg('#matchMessage',result.warning|| (result.generated?'Pertandingan tersimpan. Bagan babak gugur otomatis telah dibuat.':'Pertandingan dan logo tim berhasil disimpan.'));
    } catch(err) {
      if(savedId) {
        $('#matchId').value=savedId;
        $('#matchFormTitle').textContent='Edit pertandingan';
        $('#cancelMatchEdit').hidden=false;
      }
      msg('#matchMessage',savedId?`Pertandingan tersimpan, tetapi logo atau pembaruan data gagal: ${err.message}`:err.message,true);
    }
  });
  $('#cancelMatchEdit').addEventListener('click',resetMatchForm);
  $('#matchFilterNavigation').addEventListener('click',event=>{
    const button=event.target.closest('[data-match-filter]');
    if(!button) return;
    const type=button.dataset.matchFilter;
    matchFilters[type]=button.dataset.filterValue;
    if(type==='event') { matchFilters.category='all'; matchFilters.stage='all'; matchFilters.date='all'; }
    if(type==='category') { matchFilters.stage='all'; matchFilters.date='all'; }
    renderMatchTable();
  });
  $('#matchTeamSearch').addEventListener('input',()=>renderMatchTable());
  $('#downloadMatchCardReport').addEventListener('click',event=>{
    downloadMatchCardReport(event.currentTarget);
  });
  $('#matchEvent').addEventListener('change',()=>{
    fillMatchCategoryOptions($('#matchEvent').value);
    fillMatchTeamOptions($('#matchEvent').value);
    fillScorers('home');
    fillScorers('away');
    fillCards('home');
    fillCards('away');
    fillManOfMatch();
  });
  $('#matchCategory').addEventListener('change',()=>{
    fillMatchTeamOptions($('#matchEvent').value);
    fillScorers('home');
    fillScorers('away');
    fillCards('home');
    fillCards('away');
    fillManOfMatch();
  });
  for(const side of ['home','away']) {
    $(`#${side}TeamSelect`).addEventListener('change',()=>{
      const manual=$(`#${side}TeamSelect`).value==='__manual__';
      const selectedTeam=state.event_teams.find(team=>team.id===Number($(`#${side}TeamSelect`).value));
      $(`#${side}Team`).hidden=!manual;
      $(`#${side}Team`).required=manual;
      $(`#${side}Logo`).value='';
      if(!manual) $(`#${side}Team`).value=selectedTeam?.team_name||'';
      updateTeamLogoPreview(side,getMatchTeamName(side));
      fillScorers(side);
      fillCards(side);
      fillManOfMatch($('#matchManOfMatch').value);
    });
    $(`#${side}Team`).addEventListener('input',()=>{
      if($(`#${side}TeamSelect`).value==='__manual__') {
        updateTeamLogoPreview(side,getMatchTeamName(side));
        fillScorers(side);
        fillCards(side);
        fillManOfMatch($('#matchManOfMatch').value);
      }
    });
  }
  for(const side of ['home','away']) {
    $(`#${side}Logo`).addEventListener('change',e=>showLogo(side,state.matches.find(match=>match.id===Number($('#matchId').value))?.[`${side}_logo`],e.target.files[0]));
  }
  $('#settingsForm').addEventListener('submit',async e=>{
    e.preventDefault(); const data={contact_name:$('#settingName').value,contact_phone:$('#settingPhone').value,contact_phone_2:$('#settingPhone2').value,contact_email:$('#settingEmail').value,venue:$('#settingVenue').value,about:$('#settingAbout').value};
    try { await api('/api/admin/settings',{method:'PUT',body:json(data)}); await refreshData(); msg('#settingsMessage','Profil dan kontak berhasil diperbarui.'); }
    catch(err){msg('#settingsMessage',err.message,true);}
  });
  $('#sponsorForm').addEventListener('submit',async e=>{
    e.preventDefault();
    const file=$('#sponsorLogo').files[0];
    if(!file){msg('#sponsorMessage','Pilih logo sponsor terlebih dahulu.',true);return;}
    if(file.size>1024*1024){msg('#sponsorMessage','Ukuran logo maksimal 1 MB.',true);return;}
    const submit=$('#sponsorForm button[type="submit"]');
    submit.disabled=true;
    msg('#sponsorMessage','Mengunggah sponsor...');
    try {
      const processed=await processSponsorLogo(file);
      if(processed.blob.size>1024*1024) throw new Error('Logo hasil pemrosesan melebihi 1 MB. Gunakan gambar yang lebih kecil.');
      const params=new URLSearchParams({name:$('#sponsorName').value,role:$('#sponsorRole').value,link_url:$('#sponsorLink').value});
      await api(`/api/admin/sponsors?${params}`,{method:'POST',body:processed.blob,headers:{'Content-Type':processed.blob.type}});
      $('#sponsorForm').reset();
      await refreshData();
      const status=processed.removed
        ? 'Background polos logo dihapus otomatis.'
        : processed.backgroundAlreadyTransparent
          ? 'Logo sudah memiliki background transparan.'
          : processed.backgroundDetected
            ? 'Tidak ada background terpisah yang perlu dihapus.'
            : 'Background tidak polos, sehingga dipertahankan agar logo tidak rusak.';
      msg('#sponsorMessage',`Sponsor berhasil ditambahkan. ${status}`);
    } catch(err) {
      msg('#sponsorMessage',err.message,true);
    } finally {
      submit.disabled=false;
    }
  });
  $('#sponsorsTable').addEventListener('click',async e=>{
    const remove=e.target.closest('[data-delete-sponsor]');
    if(!remove||!confirm('Hapus sponsor ini dari website?')) return;
    try {
      await api(`/api/admin/sponsors/${remove.dataset.deleteSponsor}`,{method:'DELETE'});
      await refreshData();
      msg('#sponsorMessage','Sponsor berhasil dihapus.');
    } catch(err) {
      msg('#sponsorMessage',err.message,true);
    }
  });
  $('#newsForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const submit=form.querySelector('button[type="submit"]');
    const thumbnail=$('#newsThumbnail').files[0]||null;
    const galleryFiles=[...$('#newsGalleryFiles').files];
    if(thumbnail&&thumbnail.size>5*1024*1024) {
      msg('#newsMessage','Ukuran thumbnail maksimal 5 MB.',true);
      return;
    }
    if(galleryFiles.some(file=>file.size>5*1024*1024)) {
      msg('#newsMessage','Ukuran setiap foto galeri maksimal 5 MB.',true);
      return;
    }
    const current=state.news.find(article=>article.id===Number($('#newsArticleId').value));
    if((current?.gallery?.length||0)+galleryFiles.length>12) {
      msg('#newsMessage','Galeri setiap berita maksimal 12 foto.',true);
      return;
    }
    submit.disabled=true;
    msg('#newsMessage','Menyimpan berita...');
    let savedId=Number($('#newsArticleId').value)||null;
    try {
      const payload={
        title:$('#newsTitle').value,
        category:$('#newsCategory').value,
        author:$('#newsAuthor').value,
        excerpt:$('#newsExcerpt').value,
        content:$('#newsContent').value,
        status:$('#newsStatus').value,
        is_featured:$('#newsFeatured').checked
      };
      if(savedId) {
        await api(`/api/admin/news/${savedId}`,{method:'PUT',body:json(payload)});
      } else {
        const created=await api('/api/admin/news',{method:'POST',body:json(payload)});
        savedId=created.id;
        $('#newsArticleId').value=savedId;
        state.selectedNewsId=savedId;
      }
      if(thumbnail) await api(`/api/admin/news/${savedId}/thumbnail`,{method:'PUT',body:thumbnail});
      for(const file of galleryFiles) {
        await api(`/api/admin/news/${savedId}/gallery`,{method:'POST',body:file});
      }
      await refreshData();
      resetNewsForm();
      msg('#newsMessage',`Berita berhasil disimpan${payload.status==='published'?' dan dipublikasikan':' sebagai draft'}.`);
    } catch(error) {
      msg('#newsMessage',savedId
        ?`Berita tersimpan, tetapi unggahan media atau proses lanjutan gagal: ${error.message}`
        :error.message,true);
    } finally {
      submit.disabled=false;
    }
  });
  $('#newsFormReset').addEventListener('click',resetNewsForm);
  $('#newsThumbnail').addEventListener('change',event=>{
    const file=event.target.files[0];
    if(!file) return;
    if(newsThumbnailPreviewUrl) URL.revokeObjectURL(newsThumbnailPreviewUrl);
    newsThumbnailPreviewUrl=URL.createObjectURL(file);
    $('#newsThumbnailPreview').src=newsThumbnailPreviewUrl;
    $('#newsThumbnailPreview').hidden=false;
    $('#newsThumbnailStatus').textContent=`Thumbnail baru: ${file.name}`;
  });
  $('#newsThumbnailRemove').addEventListener('click',async()=>{
    const id=Number($('#newsArticleId').value);
    if(!id) return;
    if(!confirm('Hapus thumbnail berita ini?')) return;
    try {
      await api(`/api/admin/news/${id}/thumbnail`,{method:'DELETE'});
      await refreshData();
      editNews(id);
      msg('#newsMessage','Thumbnail berita berhasil dihapus.');
    } catch(error) {
      msg('#newsMessage',error.message,true);
    }
  });
  $('#newsTable').addEventListener('click',async event=>{
    const edit=event.target.closest('[data-edit-news]');
    if(edit) {
      editNews(edit.dataset.editNews);
      return;
    }
    const remove=event.target.closest('[data-delete-news]');
    if(!remove) return;
    const title=remove.dataset.newsTitle;
    if(!confirm(`Hapus berita "${title}" beserta thumbnail dan seluruh foto galerinya?`)) return;
    remove.disabled=true;
    try {
      await api(`/api/admin/news/${remove.dataset.deleteNews}`,{method:'DELETE'});
      if(Number($('#newsArticleId').value)===Number(remove.dataset.deleteNews)) resetNewsForm();
      await refreshData();
      msg('#newsMessage',`Berita "${title}" berhasil dihapus.`);
    } catch(error) {
      msg('#newsMessage',error.message,true);
      remove.disabled=false;
    }
  });
  $('#newsGalleryAdmin').addEventListener('click',async event=>{
    const remove=event.target.closest('[data-delete-news-gallery-image]');
    if(!remove||!confirm('Hapus foto ini dari galeri berita?')) return;
    const newsId=Number($('#newsArticleId').value);
    try {
      await api(`/api/admin/news/${newsId}/gallery/${remove.dataset.deleteNewsGalleryImage}`,{method:'DELETE'});
      await refreshData();
      editNews(newsId);
      msg('#newsMessage','Foto galeri berhasil dihapus.');
    } catch(error) {
      msg('#newsMessage',error.message,true);
    }
  });
  $('#passwordForm').addEventListener('submit',async e=>{
    e.preventDefault(); if($('#newPassword').value!==$('#confirmPassword').value){msg('#passwordMessage','Konfirmasi password baru tidak sama.',true);return;}
    try { await api('/api/admin/change-password',{method:'POST',body:json({current_password:$('#currentPassword').value,new_password:$('#newPassword').value})}); $('#passwordForm').reset(); msg('#passwordMessage','Password berhasil diperbarui. Gunakan password baru saat login berikutnya.'); }
    catch(err){msg('#passwordMessage',err.message,true);}
  });
  $('#adminUsernameForm').addEventListener('submit',async event=>{
    event.preventDefault();
    try {
      const result=await api('/api/admin/change-username',{
        method:'PUT',
        body:json({
          current_password:$('#adminUsernameCurrentPassword').value,
          new_username:$('#newAdminUsername').value
        })
      });
      $('#adminUsernameForm').reset();
      showDashboard(result.username);
      msg('#adminUsernameMessage','Username admin berhasil diperbarui.');
    } catch(error) {
      msg('#adminUsernameMessage',error.message,true);
    }
  });
  $('#eventsTable').addEventListener('click',async e=>{
    const edit=e.target.closest('[data-edit-event]'), del=e.target.closest('[data-delete-event]');
    const exportButton=e.target.closest('[data-export-player-names]');
    if(exportButton) { await downloadPlayerNames(exportButton.dataset.exportPlayerNames,exportButton); return; }
    if(edit) editEvent(edit.dataset.editEvent);
    if(del && confirm('Hapus event ini? Pertandingan yang terkait tetap ada, tetapi hubungan event akan dilepas.')) {
      try { await api(`/api/admin/events/${del.dataset.deleteEvent}`,{method:'DELETE'}); await refreshData(); }
      catch(err){alert(err.message);}
    }
  });
  $('#adminRegistrationEvent').addEventListener('change',()=>{
    fillAdminRegistrationCategories();
    renderAdminRegistrationMembers();
  });
  $('#adminRegistrationCategory').addEventListener('change',renderAdminRegistrationMembers);
  $('#adminRegistrationTeam').addEventListener('change',renderAdminRegistrationMembers);
  $('#adminRegistrationStaff').addEventListener('change', event => {
    if (!event.target.matches('[data-admin-registration-staff]:checked')) return;
    const checked=[...$('#adminRegistrationStaff').querySelectorAll('[data-admin-registration-staff]:checked')];
    if (checked.length>2) {
      checked.slice(2).forEach(input=>{ input.checked=false; });
      msg('#adminEventTeamRegistrationMessage','Maksimal 2 pelatih/ofisial dapat didaftarkan untuk event ini.',true);
    } else {
      msg('#adminEventTeamRegistrationMessage','');
    }
  });
  $('#adminEventTeamRegistrationForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const playerIds=[...$('#adminRegistrationPlayers').querySelectorAll('[data-admin-registration-player]:checked')].map(input=>Number(input.value));
    const staffIds=[...$('#adminRegistrationStaff').querySelectorAll('[data-admin-registration-staff]:checked')].map(input=>Number(input.value));
    if(staffIds.length<1 || staffIds.length>2) {
      msg('#adminEventTeamRegistrationMessage','Pilih 1–2 pelatih/ofisial untuk didaftarkan.',true);
      return;
    }
    try {
      await api('/api/admin/event-team-registrations',{
        method:'POST',
        body:json({
          event_id:Number($('#adminRegistrationEvent').value),
          event_category:$('#adminRegistrationCategory').value,
          team_account_id:Number($('#adminRegistrationTeam').value),
          player_ids:playerIds,
          staff_ids:staffIds
        })
      });
      await refreshData();
      msg('#adminEventTeamRegistrationMessage','Tim berhasil didaftarkan dan langsung masuk ke daftar peserta event.');
    } catch(error) {
      msg('#adminEventTeamRegistrationMessage',error.message,true);
    }
  });
  $('#teamEventRegistrationCards').addEventListener('click',async event=>{
    const sortButton=event.target.closest('[data-lineup-sort]');
    if(sortButton){
      const registrationId=Number(sortButton.dataset.registrationId);
      const index=Number(sortButton.dataset.playerIndex);
      const lineup=state.registrationLineups[registrationId]||[];
      const target=sortButton.dataset.lineupSort==='up'?index-1:index+1;
      if(target>=0&&target<lineup.length){
        [lineup[index],lineup[target]]=[lineup[target],lineup[index]];
        renderTeamEventRegistrationQueue();
      }
      return;
    }
    const removeButton=event.target.closest('[data-lineup-remove]');
    if(removeButton){
      const registrationId=Number(removeButton.dataset.registrationId);
      const lineup=state.registrationLineups[registrationId]||[];
      if(lineup.length>1){
        lineup.splice(Number(removeButton.dataset.playerIndex),1);
        renderTeamEventRegistrationQueue();
      }
      return;
    }
    const addButton=event.target.closest('[data-lineup-add]');
    if(addButton){
      const registrationId=Number(addButton.dataset.registrationId);
      const select=$(`[data-add-player-select="${registrationId}"]`);
      const playerId=Number(select?.value);
      if(!playerId)return;
      const player=(state.team_players||[]).find(item=>Number(item.id)===playerId);
      if(!player)return;
      const lineup=state.registrationLineups[registrationId]||[];
      lineup.push({
        team_account_player_id:player.id,name:player.name,number:player.number,position:player.position,
        birth_place:player.birth_place,birth_date:player.birth_date,photo:player.photo_name,verified:Number(player.verified)===1
      });
      renderTeamEventRegistrationQueue();
      return;
    }
    const saveButton=event.target.closest('[data-lineup-save]');
    if(saveButton){
      const registrationId=Number(saveButton.dataset.lineupSave);
      const lineup=state.registrationLineups[registrationId]||[];
      saveButton.disabled=true;
      try{
        await api(`/api/admin/participant-registrations/${registrationId}/lineup`,{
          method:'PUT',body:json({player_ids:lineup.map(player=>Number(player.team_account_player_id||player.id)).filter(Number.isInteger)})
        });
        await refreshData();
        msg('#teamEventRegistrationReviewMessage','Lineup pendaftaran berhasil disimpan.');
      }catch(error){
        saveButton.disabled=false;
        msg('#teamEventRegistrationReviewMessage',error.message,true);
      }
      return;
    }
    const button=event.target.closest('[data-review-team-registration]');
    if(!button) return;
    const registration=state.participant_registrations.find(item=>item.id===Number(button.dataset.reviewTeamRegistration));
    const status=button.dataset.reviewStatus;
    if(!registration||!['approved','rejected'].includes(status)) return;
    if(status==='rejected'&&!confirm(`Tolak pendaftaran ${registration.team_name}?`)) return;
    button.disabled=true;
    msg('#teamEventRegistrationReviewMessage',status==='approved'?'Menyetujui pendaftaran...':'Menolak pendaftaran...');
    try {
      await api(`/api/admin/participant-registrations/${registration.id}`,{method:'PUT',body:json({status})});
      await refreshData();
      msg('#teamEventRegistrationReviewMessage',status==='approved'
        ?`${registration.team_name} disetujui dan sekarang masuk ke daftar peserta event.`
        :`Pendaftaran ${registration.team_name} ditolak.`);
    } catch(error) {
      button.disabled=false;
      msg('#teamEventRegistrationReviewMessage',error.message,true);
    }
  });
  $('#approvedTeamRegistrationCards').addEventListener('click',event=>{
    const button=event.target.closest('[data-open-approved-team]');
    if(!button)return;
    state.selectedApprovedTeamId=Number(button.dataset.openApprovedTeam);
    state.approvedPlayerSearch='';
    $('#approvedPlayerSearch').value='';
    renderApprovedTeamRegistrationCards();
    $('#approvedTeamDetail').scrollIntoView({behavior:'smooth',block:'start'});
  });
  $('#closeApprovedTeamDetail').addEventListener('click',()=>{
    state.selectedApprovedTeamId=null;
    state.approvedPlayerSearch='';
    $('#approvedPlayerSearch').value='';
    renderApprovedTeamRegistrationCards();
  });
  $('#approvedTeamDetailContent').addEventListener('click',async event=>{
    const card=event.target.closest('[data-approved-team-card]');
    if(!card)return;
    const registrationId=Number(card.dataset.approvedTeamCard);
    const registration=(state.event_teams||[]).find(item=>item.id===registrationId);
    const remove=event.target.closest('[data-remove-approved-member]');
    if(remove){
      const playerRow=remove.closest('[data-approved-player-row]');
      const staffRow=remove.closest('[data-approved-staff-row]');
      const row=playerRow||staffRow;
      const list=row?.parentElement;
      if(playerRow&&list.querySelectorAll('[data-approved-player-row]').length<=1){
        msg('#approvedTeamRegistrationMessage','Tim harus memiliki minimal satu pemain.',true);
        return;
      }
      row?.remove();
      if(list){
        const remaining=list.querySelectorAll(playerRow?'[data-approved-player-row]':'[data-approved-staff-row]');
        list.closest('.approved-roster-editor')?.querySelector('h4 span')?.replaceChildren(
          document.createTextNode(String(remaining.length))
        );
        if(playerRow&&remaining.length===1){
          remaining[0].querySelector('[data-remove-approved-member]').disabled=true;
        }
      }
      return;
    }
    if(event.target.closest('[data-add-approved-player]')){
      const picker=card.querySelector('[data-approved-player-picker]');
      picker.hidden=!picker.hidden;
      return;
    }
    if(event.target.closest('[data-add-selected-approved-players]')){
      const list=card.querySelector('[data-approved-players]');
      const picker=card.querySelector('[data-approved-player-picker]');
      const choices=[...picker.querySelectorAll('[data-approved-player-choice]:checked')];
      if(!choices.length)return;
      const maxPlayers=Number(state.events.find(item=>item.id===registration?.event_id)?.max_players_per_team)||30;
      const currentCount=list.querySelectorAll('[data-approved-player-row]').length;
      if(currentCount+choices.length>maxPlayers){
        msg('#approvedTeamRegistrationMessage',`Maksimal ${maxPlayers} pemain dalam satu tim.`,true);return;
      }
      const selectedPlayers=choices.map(choice=>
        (state.team_players||[]).find(item=>Number(item.id)===Number(choice.value))
      );
      if(selectedPlayers.some(player=>!player)){
        msg('#approvedTeamRegistrationMessage','Pemain terpilih tidak ditemukan. Muat ulang data tim dan coba lagi.',true);
        return;
      }
      if(!list.querySelector('[data-approved-player-row]'))list.replaceChildren();
      for(const [index,player] of selectedPlayers.entries()){
        const choice=choices[index];
        list.insertAdjacentHTML('beforeend',`<div class="approved-roster-row" data-approved-player-row>
          <input type="hidden" data-member-id value="">
          <input type="hidden" data-team-account-player-id value="${Number(player.id)}">
          <input data-member-name required maxlength="100" aria-label="Nama pemain" value="${escapeHtml(player.name)}">
          <input data-member-number type="number" min="0" max="9999" required aria-label="Nomor punggung" value="${escapeHtml(player.number??'')}">
          <input data-member-position required maxlength="60" aria-label="Posisi pemain" value="${escapeHtml(player.position||'')}">
          <button type="button" class="mini-btn delete" data-remove-approved-member>Hapus</button>
        </div>`);
        choice.closest('label')?.remove();
      }
      picker.querySelector('[data-add-selected-approved-players]').disabled=true;
      if(!picker.querySelector('[data-approved-player-choice]')){
        picker.querySelector('[data-approved-player-picker-list]').innerHTML=
          '<p class="team-registration-empty" data-approved-player-empty>Tidak ada pemain lain dari profil tim ini.</p>';
      }
      const rows=list.querySelectorAll('[data-approved-player-row]');
      rows.forEach(row=>{row.querySelector('[data-remove-approved-member]').disabled=rows.length===1;});
      list.closest('.approved-roster-editor')?.querySelector('h4 span')?.replaceChildren(document.createTextNode(String(rows.length)));
      filterApprovedTeamPlayers();
      return;
    }
    if(event.target.closest('[data-add-manual-approved-player]')){
      const list=card.querySelector('[data-approved-players]');
      const maxPlayers=Number(state.events.find(item=>item.id===registration?.event_id)?.max_players_per_team)||30;
      if(list.querySelectorAll('[data-approved-player-row]').length>=maxPlayers){
        msg('#approvedTeamRegistrationMessage',`Maksimal ${maxPlayers} pemain dalam satu tim.`,true);return;
      }
      if(!list.querySelector('[data-approved-player-row]'))list.replaceChildren();
      list.insertAdjacentHTML('beforeend',`<div class="approved-roster-row" data-approved-player-row>
        <input type="hidden" data-member-id value="">
        <input type="hidden" data-team-account-player-id value="">
        <input data-member-name required maxlength="100" aria-label="Nama pemain baru" placeholder="Nama pemain">
        <input data-member-number type="number" min="0" max="9999" required aria-label="Nomor punggung" placeholder="Nomor">
        <input data-member-position required maxlength="60" aria-label="Posisi pemain" placeholder="Posisi">
        <button type="button" class="mini-btn delete" data-remove-approved-member>Hapus</button>
      </div>`);
      const rows=list.querySelectorAll('[data-approved-player-row]');
      rows.forEach(row=>{row.querySelector('[data-remove-approved-member]').disabled=rows.length===1;});
      list.closest('.approved-roster-editor')?.querySelector('h4 span')?.replaceChildren(document.createTextNode(String(rows.length)));
      filterApprovedTeamPlayers();
      return;
    }
    if(event.target.closest('[data-close-approved-player-picker]')){
      card.querySelector('[data-approved-player-picker]').hidden=true;
      return;
    }
    if(event.target.closest('[data-add-approved-staff]')){
      const picker=card.querySelector('[data-approved-staff-picker]');
      picker.hidden=!picker.hidden;
      return;
    }
    if(event.target.closest('[data-add-selected-approved-staff]')){
      const list=card.querySelector('[data-approved-staff]');
      const picker=card.querySelector('[data-approved-staff-picker]');
      const choices=[...picker.querySelectorAll('[data-approved-staff-choice]:checked')];
      if(!choices.length)return;
      if(list.querySelectorAll('[data-approved-staff-row]').length+choices.length>10){
        msg('#approvedTeamRegistrationMessage','Maksimal 10 staf dalam satu tim.',true);return;
      }
      const selectedStaff=choices.map(choice=>{
        const team=(state.teams||[]).find(item=>Number(item.id)===Number(registration?.team_account_id));
        return team?.staff?.find(member=>Number(member.id)===Number(choice.value));
      });
      if(selectedStaff.some(member=>!member)){
        msg('#approvedTeamRegistrationMessage','Staf terpilih tidak ditemukan. Muat ulang data tim dan coba lagi.',true);
        return;
      }
      if(!list.querySelector('[data-approved-staff-row]'))list.replaceChildren();
      for(const [index,member] of selectedStaff.entries()){
        const choice=choices[index];
        list.insertAdjacentHTML('beforeend',`<div class="approved-roster-row staff" data-approved-staff-row>
          <input type="hidden" data-member-id value="">
          <input type="hidden" data-team-account-staff-id value="${Number(member.id)}">
          <input data-member-name required maxlength="100" aria-label="Nama staf" value="${escapeHtml(member.name)}">
          <select data-member-role aria-label="Peran staf"><option${member.role==='Pelatih'?' selected':''}>Pelatih</option><option${member.role==='Ofisial'?' selected':''}>Ofisial</option></select>
          <input data-member-position required maxlength="60" aria-label="Jabatan staf" value="${escapeHtml(member.position||'')}">
          <button type="button" class="mini-btn delete" data-remove-approved-member>Hapus</button>
        </div>`);
        choice.closest('label')?.remove();
      }
      picker.querySelector('[data-add-selected-approved-staff]').disabled=true;
      if(!picker.querySelector('[data-approved-staff-choice]')){
        picker.querySelector('[data-approved-staff-picker-list]').innerHTML=
          '<p class="team-registration-empty" data-approved-staff-empty>Tidak ada staf lain dari profil tim ini.</p>';
      }
      list.closest('.approved-roster-editor')?.querySelector('h4 span')?.replaceChildren(
        document.createTextNode(String(list.querySelectorAll('[data-approved-staff-row]').length))
      );
      return;
    }
    if(event.target.closest('[data-add-manual-approved-staff]')){
      const list=card.querySelector('[data-approved-staff]');
      if(list.querySelectorAll('[data-approved-staff-row]').length>=10){
        msg('#approvedTeamRegistrationMessage','Maksimal 10 staf dalam satu tim.',true);return;
      }
      if(!list.querySelector('[data-approved-staff-row]'))list.replaceChildren();
      list.insertAdjacentHTML('beforeend',`<div class="approved-roster-row staff" data-approved-staff-row>
        <input type="hidden" data-member-id value="">
        <input type="hidden" data-team-account-staff-id value="">
        <input data-member-name required maxlength="100" aria-label="Nama staf baru" placeholder="Nama staf">
        <select data-member-role aria-label="Peran staf"><option>Pelatih</option><option>Ofisial</option></select>
        <input data-member-position required maxlength="60" aria-label="Jabatan staf" placeholder="Jabatan">
        <button type="button" class="mini-btn delete" data-remove-approved-member>Hapus</button>
      </div>`);
      list.closest('.approved-roster-editor')?.querySelector('h4 span')?.replaceChildren(
        document.createTextNode(String(list.querySelectorAll('[data-approved-staff-row]').length))
      );
      return;
    }
    if(event.target.closest('[data-close-approved-staff-picker]')){
      card.querySelector('[data-approved-staff-picker]').hidden=true;
      return;
    }
    const deleteButton=event.target.closest('[data-delete-approved-team]');
    if(deleteButton){
      if(!registration||!confirm(`Hapus tim ${registration.team_name} dari event? Roster peserta juga akan dihapus.`))return;
      deleteButton.disabled=true;
      try{
        await api(`/api/admin/event-teams/${registrationId}`,{method:'DELETE'});
        await refreshData();
        msg('#approvedTeamRegistrationMessage','Tim dan roster berhasil dihapus.');
      }catch(error){
        deleteButton.disabled=false;
        msg('#approvedTeamRegistrationMessage',error.message,true);
      }
    }
  });
  $('#approvedTeamDetailContent').addEventListener('submit',async event=>{
    const form=event.target.closest('[data-approved-team-form]');
    if(!form)return;
    event.preventDefault();
    const collectRows=(selector,kind)=>[...form.querySelectorAll(selector)].map(row=>({
      id:row.querySelector('[data-member-id]').value||undefined,
      name:row.querySelector('[data-member-name]').value,
      ...(kind==='player'?{
        team_account_player_id:row.querySelector('[data-team-account-player-id]')?.value||undefined,
        number:row.querySelector('[data-member-number]').value,
        position:row.querySelector('[data-member-position]').value
      }:{
        team_account_staff_id:row.querySelector('[data-team-account-staff-id]')?.value||undefined,
        role:row.querySelector('[data-member-role]').value,
        position:row.querySelector('[data-member-position]').value
      })
    }));
    const submit=form.querySelector('[type="submit"]');
    submit.disabled=true;
    try{
      const result=await api(`/api/admin/event-teams/${form.dataset.approvedTeamForm}/roster`,{
        method:'PUT',
        body:json({
          team_name:form.elements.team_name.value,
          event_category:form.elements.event_category.value,
          players:collectRows('[data-approved-player-row]','player'),
          staff:collectRows('[data-approved-staff-row]','staff')
        })
      });
      await refreshData();
      msg('#approvedTeamRegistrationMessage',result.warning||'Data tim dan roster berhasil diperbarui.');
    }catch(error){
      submit.disabled=false;
      msg('#approvedTeamRegistrationMessage',error.message,true);
    }
  });
  $('#approvedTeamDetailContent').addEventListener('change',event=>{
    if(event.target.matches('[data-approved-player-choice]')){
      const picker=event.target.closest('[data-approved-player-picker]');
      const addButton=picker?.querySelector('[data-add-selected-approved-players]');
      if(addButton)addButton.disabled=!picker.querySelector('[data-approved-player-choice]:checked');
    } else if(event.target.matches('[data-approved-staff-choice]')){
      const picker=event.target.closest('[data-approved-staff-picker]');
      const addButton=picker?.querySelector('[data-add-selected-approved-staff]');
      if(addButton)addButton.disabled=!picker.querySelector('[data-approved-staff-choice]:checked');
    }
  });
  $('#matchesTable').addEventListener('click',async e=>{
    const edit=e.target.closest('[data-edit-match]'), del=e.target.closest('[data-delete-match]');
    if(edit) editMatch(edit.dataset.editMatch);
    if(del && confirm('Yakin ingin menghapus pertandingan ini?')) {
      try { await api(`/api/admin/matches/${del.dataset.deleteMatch}`,{method:'DELETE'}); await refreshData(); }
      catch(err){alert(err.message);}
    }
  });
  $('#approvedTeamSearch').addEventListener('input',event=>{
    state.approvedTeamSearch=event.target.value;
    renderApprovedTeamRegistrationCards();
  });
  $('#approvedPlayerSearch').addEventListener('input',event=>{
    state.approvedPlayerSearch=event.target.value;
    filterApprovedTeamPlayers();
  });
  $('#adminTeamSearch').addEventListener('input',event=>{
    state.teamSearch=event.target.value;
    const query=String(state.teamSearch||'').trim().toLocaleLowerCase('id-ID');
    if(query){
      const normalize=value=>String(value||'').toLocaleLowerCase('id-ID');
      const currentVisible=(state.teams||[]).some(team=>team.id===state.selectedTeamId&&normalize(team.team_name).includes(query));
      if(!currentVisible) state.selectedTeamId=null;
    } else if(state.selectedTeamId && !(state.teams||[]).some(team=>team.id===state.selectedTeamId)){
      state.selectedTeamId=null;
    }
    renderTeamPlayers();
  });
  $('#adminTeamPlayerSearch').addEventListener('input',event=>{
    state.playerSearch=event.target.value;
    renderSelectedTeam();
  });
  $('#adminTeamGrid').addEventListener('click',event=>{
    const permissionToggle=event.target.closest('[data-team-player-edit]');
    if(permissionToggle){
      event.preventDefault(); event.stopPropagation();
      const allowed=permissionToggle.dataset.allowed==='true';
      permissionToggle.disabled=true;
      api(`/api/admin/teams/${permissionToggle.dataset.teamPlayerEdit}/player-edit-permission`,{
        method:'PUT',body:json({allowed:!allowed})
      }).then(()=>refreshData()).catch(error=>msg('#teamPlayerMessage',error.message,true))
        .finally(()=>{permissionToggle.disabled=false;});
      return;
    }
    const card=event.target.closest('[data-open-team]');
    if(!card) return;
    state.selectedTeamId=Number(card.dataset.openTeam);
    state.playerSearch='';
    $('#adminTeamPlayerSearch').value='';
    renderSelectedTeam();
    $('#adminTeamDetail').scrollIntoView({behavior:'smooth',block:'start'});
  });
  $('#closeAdminTeamDetail').addEventListener('click',()=>{
    state.selectedTeamId=null;
    state.playerSearch='';
    $('#adminTeamPlayerSearch').value='';
    renderSelectedTeam();
  });
  $('#adminTeamDetail').addEventListener('click',async event=>{
    const verify=event.target.closest('[data-verify-player]');
    if(verify){
      verify.disabled=true;
      msg('#teamPlayerMessage','Memperbarui status verifikasi...');
      try {
        const result=await api(`/api/admin/team-players/${verify.dataset.verifyPlayer}/verification`,{
          method:'PUT',
          body:json({verified:verify.dataset.nextVerification==='true'})
        });
        await refreshData();
        msg('#teamPlayerMessage',result.participant_account
          ? `Pemain terverifikasi. Akun peserta: username ${result.participant_account.username}, password ${result.participant_account.password}. Sampaikan secara pribadi.`
          : 'Status verifikasi pemain berhasil diperbarui.');
      } catch(error){ msg('#teamPlayerMessage',error.message,true); verify.disabled=false; }
      return;
    }
    const editPlayer=event.target.closest('[data-edit-team-player]');
    if(editPlayer){
      const team=(state.teams||[]).find(item=>item.id===state.selectedTeamId);
      const player=team?.players.find(item=>item.id===Number(editPlayer.dataset.editTeamPlayer));
      if(!player) return;
      $('#adminPlayerEditId').value=String(player.id);
      $('#adminPlayerEditTitle').textContent=`${player.name} · #${player.number}`;
      $('#adminPlayerEditName').value=player.name||'';
      $('#adminPlayerEditNumber').value=player.number||0;
      $('#adminPlayerEditPosition').value=player.position||'';
      $('#adminPlayerEditBirthPlace').value=player.birth_place||'';
      $('#adminPlayerEditBirthDate').value=player.birth_date||'';
      $('#adminPlayerEditNik').value=player.nik||'';
      $('#adminPlayerEditPhoto').value='';
      $('#adminPlayerEditMessage').textContent='';
      $('#adminPlayerEditDialog').showModal();
      return;
    }
    const editStaff=event.target.closest('[data-edit-team-staff]');
    if(editStaff){
      const team=(state.teams||[]).find(item=>item.id===state.selectedTeamId);
      const member=team?.staff.find(item=>item.id===Number(editStaff.dataset.editTeamStaff));
      if(!member) return;
      $('#adminStaffEditId').value=String(member.id);
      $('#adminStaffEditTitle').textContent=member.name;
      $('#adminStaffEditName').value=member.name||'';
      $('#adminStaffEditRole').value=member.role||'Pelatih';
      $('#adminStaffEditPosition').value=member.position||'';
      $('#adminStaffEditPhoto').value='';
      $('#adminStaffEditMessage').textContent='';
      $('#adminStaffEditDialog').showModal();
      return;
    }
    const deletePlayer=event.target.closest('[data-delete-team-player]');
    if(deletePlayer){
      if(!confirm(`Hapus pemain ${deletePlayer.dataset.memberName}?`)) return;
      try { await api(`/api/admin/team-players/${deletePlayer.dataset.deleteTeamPlayer}`,{method:'DELETE'}); await refreshData(); msg('#teamPlayerMessage','Pemain berhasil dihapus.'); }
      catch(error){ msg('#teamPlayerMessage',error.message,true); }
      return;
    }
    const deleteStaff=event.target.closest('[data-delete-team-staff]');
    if(deleteStaff){
      if(!confirm(`Hapus staf ${deleteStaff.dataset.memberName}?`)) return;
      try { await api(`/api/admin/team-staff/${deleteStaff.dataset.deleteTeamStaff}`,{method:'DELETE'}); await refreshData(); msg('#teamPlayerMessage','Staf berhasil dihapus.'); }
      catch(error){ msg('#teamPlayerMessage',error.message,true); }
    }
  });
  $('#closeAdminPlayerEdit').addEventListener('click',()=>$('#adminPlayerEditDialog').close());
  $('#closeAdminStaffEdit').addEventListener('click',()=>$('#adminStaffEditDialog').close());
  $('#adminPlayerEditDialog').addEventListener('click',event=>{
    if(event.target===$('#adminPlayerEditDialog')) $('#adminPlayerEditDialog').close();
  });
  $('#adminStaffEditDialog').addEventListener('click',event=>{
    if(event.target===$('#adminStaffEditDialog')) $('#adminStaffEditDialog').close();
  });
  $('#adminPlayerEditForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const id=$('#adminPlayerEditId').value;
    const button=$('#adminPlayerEditForm button[type="submit"]');
    button.disabled=true;
    try{
      await api(`/api/admin/team-players/${id}`,{
        method:'PUT',
        body:json({
          name:$('#adminPlayerEditName').value,
          number:Number($('#adminPlayerEditNumber').value),
          position:$('#adminPlayerEditPosition').value,
          birth_place:$('#adminPlayerEditBirthPlace').value,
          birth_date:$('#adminPlayerEditBirthDate').value,
          nik:$('#adminPlayerEditNik').value
        })
      });
      const file=$('#adminPlayerEditPhoto').files[0];
      if(file){
        if(file.size>2*1024*1024) throw new Error('Foto pemain maksimal 2 MB.');
        await api(`/api/admin/team-players/${id}/photo`,{method:'PUT',body:file});
      }
      $('#adminPlayerEditDialog').close();
      await refreshData();
      msg('#teamPlayerMessage','Data pemain berhasil diperbarui dan status verifikasi diatur ulang.');
    }catch(error){ msg('#adminPlayerEditMessage',error.message,true); }
    finally{button.disabled=false;}
  });
  $('#adminStaffEditForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const id=$('#adminStaffEditId').value;
    const button=$('#adminStaffEditForm button[type="submit"]');
    button.disabled=true;
    try{
      await api(`/api/admin/team-staff/${id}`,{
        method:'PUT',
        body:json({
          name:$('#adminStaffEditName').value,
          role:$('#adminStaffEditRole').value,
          position:$('#adminStaffEditPosition').value
        })
      });
      const file=$('#adminStaffEditPhoto').files[0];
      if(file){
        if(file.size>2*1024*1024) throw new Error('Foto staf maksimal 2 MB.');
        await api(`/api/admin/team-staff/${id}/photo`,{method:'PUT',body:file});
      }
      $('#adminStaffEditDialog').close();
      await refreshData();
      msg('#teamPlayerMessage','Data staf berhasil diperbarui.');
    }catch(error){ msg('#adminStaffEditMessage',error.message,true); }
    finally{button.disabled=false;}
  });
  checkSession();
})();