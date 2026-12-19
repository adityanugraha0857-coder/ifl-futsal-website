(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[char]));
  const state = { members:[],teams:[],new_accounts:[] };
  let loaded = false;
  let selectedPassTeam = '';

  function message(selector,text,error=false) {
    const element=$(selector);
    element.textContent=text;
    element.classList.toggle('error',error);
  }
  async function api(url,options={}) {
    const body=options.body;
    const response=await fetch(url,{
      ...options,
      credentials:'same-origin',
      headers:{
        ...(body instanceof Blob ? {'Content-Type':body.type} : {}),
        ...(body && !(body instanceof Blob) ? {'Content-Type':'application/json'} : {}),
        ...(options.headers||{})
      }
    });
    let payload={};
    try { payload=await response.json(); } catch {}
    if(!response.ok) throw new Error(payload.error||`Permintaan gagal (HTTP ${response.status}).`);
    return payload;
  }
  const json = value => JSON.stringify(value);
  const roleName = role => ({player:'Pemain',coach:'Pelatih',official:'Official'}[role]||role);
  const dateTime = value => value ? new Intl.DateTimeFormat('id-ID',{
    dateStyle:'medium',timeStyle:'short'
  }).format(new Date(`${value.replace(' ','T')}Z`)) : '—';

  async function refresh() {
    const [data,teams]=await Promise.all([api('/api/admin/pass'),api('/api/admin/teams')]);
    Object.assign(state,data,{teams:teams.teams||[]});
    render();
    loaded=true;
  }
  function renderStats() {
    const stats=state.stats||{};
    const cards=[
      ['TOTAL ANGGOTA',stats.total||0],
      ['PEMAIN',stats.players||0],
      ['PELATIH',stats.coaches||0],
      ['OFFICIAL',stats.officials||0],
      ['AKTIF',stats.active||0]
    ];
    $('#passAdminStats').innerHTML=cards.map(([label,value])=>
      `<div class="pass-stat"><span>${label}</span><strong>${Number(value).toLocaleString('id-ID')}</strong></div>`
    ).join('');
  }
  function passTeamGroups() {
    const groups = new Map();
    const normalize = value => String(value || '').trim().replace(/\s+/g,' ').toLocaleLowerCase('id-ID');
    for (const member of state.members) {
      const team = state.teams.find(item=>item.id===member.team_account_id) ||
        state.teams.find(item=>normalize(item.team_name)===normalize(member.team_name));
      const key = team ? `team:${team.id}` : `name:${normalize(member.team_name)}`;
      if (!groups.has(key)) groups.set(key,{
        key,name:team?.team_name||member.team_name,team,members:[]
      });
      groups.get(key).members.push(member);
    }
    return [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,'id'));
  }
  function renderPassTeams() {
    $('#passTeamsGrid').hidden=Boolean(selectedPassTeam);
    $('#passTeamDetail').hidden=!selectedPassTeam;
    if (selectedPassTeam) return;
    const groups=passTeamGroups();
    $('#passTeamsGrid').innerHTML=groups.length?groups.map(group=>{
      const active=group.members.filter(member=>member.status==='active').length;
      const cards=group.members.filter(member=>member.card_enabled).length;
      const logo=group.team?.logo_name
        ? `<img src="/team-logos/${encodeURIComponent(group.team.logo_name)}" alt="Logo ${escapeHtml(group.name)}">`
        : `<span class="admin-team-logo-empty">${escapeHtml(group.name.slice(0,3).toUpperCase())}</span>`;
      return `<button class="admin-team-card pass-team-card" type="button" data-pass-team="${escapeHtml(group.key)}">
        <span class="admin-team-logo">${logo}</span>
        <span class="admin-team-card-info"><b>${escapeHtml(group.name)}</b><small>ANGGOTA & DIGITAL PASS</small></span>
        <span class="admin-team-counts"><b>${group.members.length} ANGGOTA</b><b>${cards} ID CARD</b><em>${active} AKTIF</em></span>
        <span class="admin-team-open">KELOLA TIM <b>↗</b></span>
      </button>`;
    }).join(''):'<p class="password-hint">Belum ada anggota yang memiliki akun atau ID Card.</p>';
  }
  function renderMembers() {
    renderPassTeams();
    if (!selectedPassTeam) return;
    const group=passTeamGroups().find(item=>item.key===selectedPassTeam);
    if (!group) {
      selectedPassTeam='';
      return renderMembers();
    }
    const logo=group.team?.logo_name
      ? `<img src="/team-logos/${encodeURIComponent(group.team.logo_name)}" alt="Logo ${escapeHtml(group.name)}">`
      : `<span class="admin-team-logo-empty">${escapeHtml(group.name.slice(0,3).toUpperCase())}</span>`;
    $('#passTeamDetailHeading').innerHTML=`<span class="admin-team-detail-logo">${logo}</span><div><p class="eyebrow">ANGGOTA & DIGITAL PASS</p><h2>${escapeHtml(group.name)}</h2><small>${group.members.length} anggota · ${group.members.filter(member=>member.card_enabled).length} ID Card aktif</small></div>`;
    const search=$('#passMemberSearch').value.trim().toLocaleLowerCase('id-ID');
    const role=$('#passMemberRoleFilter').value;
    const status=$('#passMemberStatusFilter').value;
    const members=group.members.filter(member=>
      (!search||`${member.member_name} ${member.member_code} ${member.team_name} ${member.account_username||''}`.toLocaleLowerCase('id-ID').includes(search))&&
      (!role||member.member_type===role)&&(!status||member.status===status));
    $('#passMembersGrid').innerHTML=members.length?members.map(member=>{
      const cardActive=Boolean(member.card_enabled);
      const cardIssued=member.card_enabled!==null&&member.card_enabled!==undefined;
      const sourceStatus=member.source_valid?'':' · Perlu verifikasi roster';
      const initials=member.member_name.split(/\s+/).slice(0,2).map(part=>part[0]||'').join('').toUpperCase();
      const photo=member.photo_name?`<img src="/team-logos/${encodeURIComponent(member.photo_name)}" alt="">`:`<span>${escapeHtml(initials)}</span>`;
      return `<article class="pass-admin-member-card">
        <div class="pass-admin-member-main">
          <span class="pass-admin-member-photo">${photo}</span>
          <div class="pass-admin-member-info">
            <small>${escapeHtml(member.member_code)}</small>
            <b>${escapeHtml(member.member_name)}</b>
            <span>${escapeHtml(roleName(member.member_type))}${member.position&&member.position.toLocaleLowerCase('id-ID')!==roleName(member.member_type).toLocaleLowerCase('id-ID')?` · ${escapeHtml(member.position)}`:''}</span>
          </div>
        </div>
        <div class="pass-admin-member-meta">
          <div><span>AKUN PESERTA</span><b>${escapeHtml(member.account_username||'Belum dibuat')}</b></div>
          <div><span>ID CARD</span><b class="${cardActive?'active':'inactive'}">${cardActive?'AKTIF':cardIssued?'NONAKTIF':'BELUM TERBIT'}</b></div>
          <div><span>STATUS ANGGOTA</span><b class="${member.status==='active'&&member.source_valid?'active':'inactive'}">${member.status==='active'&&member.source_valid?'AKTIF':'NONAKTIF'}${escapeHtml(sourceStatus)}</b></div>
        </div>
        <div class="pass-actions">
          ${member.account_username
            ? `<button class="mini-btn" type="button" data-edit-account="${member.id}">UBAH KREDENSIAL</button>`
            : '<button class="mini-btn" type="button" disabled>AKUN BELUM DIBUAT</button>'}
          ${member.account_username
            ? `<button class="mini-btn delete" type="button" data-delete-account="${member.id}">HAPUS AKUN</button>`
            : ''}
          <button class="mini-btn" type="button" data-member-detail="${member.id}">DETAIL</button>
          ${member.source_type==='manual'?`<button class="mini-btn" type="button" data-edit-member="${member.id}">EDIT</button>`:''}
          <button class="mini-btn" type="button" data-issue-card="${member.id}">${cardActive?'TERBITKAN ULANG':cardIssued?'BUAT / TERBITKAN ULANG KARTU':'BUAT KARTU'}</button>
          ${cardActive
            ? `<button class="mini-btn" type="button" data-card-enabled="${member.id}" data-enabled="false">NONAKTIFKAN KARTU</button>`
            : cardIssued
              ? `<button class="mini-btn" type="button" data-card-enabled="${member.id}" data-enabled="true">AKTIFKAN KARTU</button>`
              : ''}
          <button class="mini-btn ${member.status==='active'?'delete':''}" type="button" data-member-status="${member.id}" data-status="${member.status==='active'?'inactive':'active'}">${member.status==='active'?'NONAKTIFKAN':'AKTIFKAN'}</button>
        </div>
      </article>`;
    }).join(''):'<p class="password-hint pass-empty">Tidak ada anggota sesuai filter.</p>';
  }
  function render() {
    const teamSelect=$('#passMemberTeam');
    const teamValue=teamSelect.value;
    teamSelect.innerHTML='<option value="">Pilih tim terdaftar</option>'+state.teams.map(team=>
      `<option value="${team.id}">${escapeHtml(team.team_name)}</option>`
    ).join('');
    if(state.teams.some(team=>String(team.id)===teamValue)) teamSelect.value=teamValue;
    renderStats();
    renderMembers();
    renderNewAccounts();
  }
  function displayCardLink(url) {
    const notice=$('#passCardLinkNotice');
    notice.hidden=false;
    notice.replaceChildren();
    const label=document.createElement('span');
    label.textContent='Simpan dan bagikan tautan privat ini kepada anggota. Tautan berlaku sebagai akses kartu; terbitkan ulang untuk mencabut tautan lama.';
    const link=document.createElement('a');
    link.href=url;link.target='_blank';link.rel='noopener';link.textContent='BUKA KARTU DIGITAL ↗';
    const copy=document.createElement('button');
    copy.type='button';copy.className='mini-btn';copy.textContent='SALIN TAUTAN';
    copy.addEventListener('click',async()=>{
      try { await navigator.clipboard.writeText(url);copy.textContent='TERSALIN'; }
      catch { window.prompt('Salin tautan kartu ini:',url); }
    });
    notice.append(label,link,copy);
    notice.scrollIntoView({behavior:'smooth',block:'nearest'});
  }
  function displayAccountCredentials(accounts) {
    const notice=$('#passAccountCredentialNotice');
    const credentials=accounts.map(account=>
      `${account.member_name} (${account.team_name})\nUsername: ${account.username}\nPassword: ${account.password}`
    ).join('\n\n');
    notice.hidden=false;
    notice.replaceChildren();
    const label=document.createElement('span');
    label.textContent=`Kredensial hanya ditampilkan satu kali setelah dibuat atau diperbarui. Sampaikan secara pribadi; password tidak dapat dibaca kembali dari database.\n\n${credentials}`;
    const copy=document.createElement('button');
    copy.type='button';copy.className='mini-btn';copy.textContent='SALIN KREDENSIAL';
    copy.addEventListener('click',async()=>{
      try { await navigator.clipboard.writeText(credentials);copy.textContent='TERSALIN'; }
      catch { window.prompt('Salin kredensial peserta:',credentials); }
    });
    notice.append(label,copy);
    notice.scrollIntoView({behavior:'smooth',block:'nearest'});
  }
  function renderNewAccounts() {
    if(state.new_accounts.length) displayAccountCredentials(state.new_accounts);
  }
  function editMember(id) {
    const member=state.members.find(item=>item.id===id);
    if(!member||member.source_type!=='manual') return;
    $('#passMemberEditId').value=member.id;
    $('#passMemberEditName').value=member.member_name;
    $('#passMemberEditRole').value=member.member_type;
    $('#passMemberEditTeam').value=member.team_name;
    $('#passMemberEditNumber').value=member.jersey_number??'';
    $('#passMemberEditPosition').value=member.position||'';
    $('#passMemberEditPhoto').value='';
    $('#passMemberEditDialog').showModal();
  }
  function editAccount(id) {
    const member=state.members.find(item=>item.id===id);
    if(!member||!member.account_username) return;
    $('#passAccountEditId').value=String(member.id);
    $('#passAccountEditTitle').textContent=member.member_name;
    $('#passAccountEditUsername').value=member.account_username;
    $('#passAccountEditPassword').value='';
    message('#passAccountEditMessage','');
    $('#passAccountEditDialog').showModal();
  }
  async function showMemberDetail(id) {
    const data=await api(`/api/admin/pass/members/${id}`);
    const member=data.member;
    const photo=member.photo_name
      ? `<img src="/team-logos/${encodeURIComponent(member.photo_name)}" alt="Foto anggota">`
      : `<span>${escapeHtml(member.member_name.split(/\s+/).slice(0,2).map(part=>part[0]||'').join('').toUpperCase())}</span>`;
    $('#passMemberDetailTitle').textContent=member.member_name;
    $('#passMemberDetailContent').innerHTML=`
      <div class="pass-detail-profile">
        <div class="pass-detail-photo">${photo}</div>
        <div><strong>${escapeHtml(member.member_name)}</strong><small>${escapeHtml(member.member_code)} · ${escapeHtml(roleName(member.member_type))}</small><small>${escapeHtml(member.team_name)}${member.jersey_number===null?'':` · #${escapeHtml(member.jersey_number)}`}</small><small>${escapeHtml(member.position||'—')} · ${member.status==='active'&&member.source_valid?'AKTIF':'NONAKTIF'}</small><small>Kartu: ${member.card_enabled?'Aktif':'Belum aktif'}${member.issued_at?` · Terbit ${escapeHtml(dateTime(member.issued_at))}`:''}</small></div>
      </div>`;
    $('#passMemberDetailDialog').showModal();
  }
  $('#passMemberCreateForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;
    message('#passMemberCreateMessage','Menyimpan anggota...');
    let memberId;
    try {
      const result=await api('/api/admin/pass/members',{
        method:'POST',
        body:json({
          member_name:$('#passMemberName').value,
          member_type:$('#passMemberRole').value,
          team_account_id:$('#passMemberTeam').value||null,
          team_name:$('#passMemberTeamName').value,
          jersey_number:$('#passMemberNumber').value,
          position:$('#passMemberPosition').value
        })
      });
      memberId=result.id;
      const credentialAccount=result.participant_account?{
        member_name:$('#passMemberName').value,
        team_name:$('#passMemberTeamName').value||
          state.teams.find(team=>String(team.id)===$('#passMemberTeam').value)?.team_name||'Tim',
        username:result.participant_account.username,
        password:result.participant_account.password
      }:null;
      const photo=$('#passMemberPhoto').files[0];
      if(photo) {
        if(photo.size>2*1024*1024) throw new Error('Foto anggota maksimal 2 MB. Anggota sudah tersimpan; unggah foto dengan ukuran yang sesuai.');
        await api(`/api/admin/pass/members/${memberId}/photo`,{method:'PUT',body:photo});
      }
      form.reset();
      await refresh();
      if(credentialAccount) displayAccountCredentials([credentialAccount]);
      if(result.card_url) displayCardLink(result.card_url);
      message('#passMemberCreateMessage','Anggota dan ID Card berhasil dibuat otomatis.');
    } catch(error) {
      message('#passMemberCreateMessage',error.message,true);
      if(memberId) await refresh().catch(()=>{});
    } finally { button.disabled=false; }
  });
  $('#passTeamsGrid').addEventListener('click',event=>{
    const button=event.target.closest('[data-pass-team]');
    if(!button) return;
    selectedPassTeam=button.dataset.passTeam;
    renderMembers();
  });
  $('#backPassTeams').addEventListener('click',()=>{
    selectedPassTeam='';
    renderMembers();
  });
  $('#passMembersGrid').addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if(!button) return;
    try {
    if(button.dataset.memberDetail) return await showMemberDetail(Number(button.dataset.memberDetail));
      if(button.dataset.editMember) return editMember(Number(button.dataset.editMember));
      if(button.dataset.editAccount) {
        return editAccount(Number(button.dataset.editAccount));
      } else if(button.dataset.deleteAccount) {
        const member=state.members.find(item=>item.id===Number(button.dataset.deleteAccount));
        if(!member||!window.confirm(`Hapus akun peserta ${member.member_name}? Akses login dan kredensial peserta ini akan dicabut permanen. Data anggota dan ID Card tidak dihapus.`)) return;
        button.disabled=true;
        await api(`/api/admin/pass/members/${button.dataset.deleteAccount}/account`,{method:'DELETE'});
        await refresh();
        message('#passMemberMessage',`Akun peserta ${member.member_name} berhasil dihapus.`);
        return;
      } else if(button.dataset.resetAccount) {
        const member=state.members.find(item=>item.id===Number(button.dataset.resetAccount));
        if(!member||!window.confirm(`Atur ulang login ${member.member_name}? Password baru menjadi tanggal lahir atau 12345678, dan sesi login saat ini akan berakhir.`)) return;
        const result=await api(`/api/admin/pass/members/${button.dataset.resetAccount}/account/reset`,{
          method:'POST',body:'{}'
        });
        await refresh();
        displayAccountCredentials([{
          member_name:member.member_name,team_name:member.team_name,
          username:result.username,password:result.password
        }]);
        message('#passMemberMessage','Kredensial peserta diatur ulang. Sampaikan secara pribadi.');
        return;
      } else if(button.dataset.issueCard) {
        const member=state.members.find(item=>item.id===Number(button.dataset.issueCard));
        if(member?.card_enabled&&!window.confirm('Terbitkan ulang QR? Tautan dan QR lama akan langsung dicabut.')) return;
        const result=await api(`/api/admin/pass/members/${button.dataset.issueCard}/card`,{method:'POST',body:'{}'});
        displayCardLink(result.card_url);
      } else if(button.dataset.cardEnabled) {
        await api(`/api/admin/pass/members/${button.dataset.cardEnabled}/card`,{
          method:'PUT',body:json({enabled:button.dataset.enabled==='true'})
        });
      } else if(button.dataset.memberStatus) {
        await api(`/api/admin/pass/members/${button.dataset.memberStatus}`,{
          method:'PUT',body:json({status:button.dataset.status})
        });
      }
      await refresh();
    } catch(error) { message('#passMemberMessage',error.message,true); }
  });
  $('#passMemberEditForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const id=$('#passMemberEditId').value;
    const button=event.currentTarget.querySelector('button[type="submit"]');
    button.disabled=true;
    try {
      await api(`/api/admin/pass/members/${id}`,{
        method:'PUT',
        body:json({
          member_name:$('#passMemberEditName').value,
          member_type:$('#passMemberEditRole').value,
          team_name:$('#passMemberEditTeam').value,
          jersey_number:$('#passMemberEditNumber').value,
          position:$('#passMemberEditPosition').value
        })
      });
      const photo=$('#passMemberEditPhoto').files[0];
      if(photo) {
        if(photo.size>2*1024*1024) throw new Error('Foto anggota maksimal 2 MB. Data anggota sudah tersimpan.');
        await api(`/api/admin/pass/members/${id}/photo`,{method:'PUT',body:photo});
      }
      $('#passMemberEditDialog').close();
      await refresh();
      message('#passMemberMessage','Data anggota manual berhasil diperbarui.');
    } catch(error) { message('#passMemberEditMessage',error.message,true); }
    finally { button.disabled=false; }
  });
  $('#passAccountEditForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const button=form.querySelector('button[type="submit"]');
    const member=state.members.find(item=>item.id===Number($('#passAccountEditId').value));
    const username=$('#passAccountEditUsername').value.trim();
    const password=$('#passAccountEditPassword').value;
    if(!member) return;
    if(username===member.account_username&&!password) {
      message('#passAccountEditMessage','Ubah username atau isi password baru terlebih dahulu.',true);
      return;
    }
    button.disabled=true;
    message('#passAccountEditMessage','Menyimpan kredensial...');
    try {
      await api(`/api/admin/pass/members/${member.id}/account`,{
        method:'PUT',
        body:json({username,password})
      });
      $('#passAccountEditDialog').close();
      await refresh();
      if(password) {
        displayAccountCredentials([{
          member_name:member.member_name,
          team_name:member.team_name,
          username,
          password
        }]);
      }
      message('#passMemberMessage',password
        ?'Username dan password baru berhasil disimpan. Password ditampilkan sekali di panel admin.'
        :'Username berhasil diperbarui.');
    } catch(error) {
      message('#passAccountEditMessage',error.message,true);
    } finally {
      button.disabled=false;
    }
  });
  $('#closePassAccountEdit').addEventListener('click',()=>$('#passAccountEditDialog').close());
  $('#passAccountEditDialog').addEventListener('click',event=>{
    if(event.target===event.currentTarget) event.currentTarget.close();
  });
  $('#passAccountEditDialog').addEventListener('close',()=>$('#passAccountEditPassword').value='');
  $('#closePassMemberEdit').addEventListener('click',()=>$('#passMemberEditDialog').close());
  $('#passMemberEditDialog').addEventListener('click',event=>{
    if(event.target===event.currentTarget) event.currentTarget.close();
  });
  $('#closePassMemberDetail').addEventListener('click',()=>$('#passMemberDetailDialog').close());
  $('#passMemberDetailDialog').addEventListener('click',event=>{
    if(event.target===event.currentTarget) event.currentTarget.close();
  });
  $('#passMemberSearch').addEventListener('input',renderMembers);
  $('#passMemberRoleFilter').addEventListener('change',renderMembers);
  $('#passMemberStatusFilter').addEventListener('change',renderMembers);
  document.querySelectorAll('.admin-tab[data-panel="playerPassPanel"]').forEach(tab=>
    tab.addEventListener('click',()=>{ if(!loaded) refresh().catch(error=>message('#passMemberMessage',error.message,true)); })
  );
})();
