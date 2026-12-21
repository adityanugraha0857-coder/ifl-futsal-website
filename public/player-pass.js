(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const searchParams = new URLSearchParams(location.search);
  const token = searchParams.get('token') || '';
  const batchTokens = (searchParams.get('batch') || '').split(',').filter(Boolean);
  const roleName = role => ({player:'PLAYER',coach:'COACH',official:'OFFICIAL'}[role]||'MEMBER');
  const passHeadingName = role => ({
    player:'PLAYER PASS',
    coach:'COACH PASS',
    official:'OFFICIAL PASS'
  }[role]||'MEMBER PASS');
  const isPassActive = member => member.status==='active'&&member.source_valid&&Boolean(member.card_enabled);
  let directoryState = null;
  let activePassRole = 'all';
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
    })[character]);
  }
  function memberInitials(name) {
    return String(name || '').split(/\s+/).slice(0,2).map(part => part[0] || '').join('').toUpperCase();
  }
  async function loadDirectory() {
    const response = await fetch('/api/pass/directory', { credentials:'same-origin', cache:'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Daftar ID Card tidak dapat dimuat.');
    directoryState = data;
    renderDirectory();
  }
  function renderDirectory(teamId) {
    $('#passLoading').hidden = true;
    if (!directoryState) return;
    if (teamId) {
      const team = directoryState.teams.find(item => item.id === teamId);
      if (!team) return;
      const search = $('#passMemberSearch')?.value.trim().toLocaleLowerCase('id-ID') || '';
      $('#passDirectory').hidden = true;
      $('#passTeamDetail').hidden = false;
      $('#passTeamHeading').innerHTML = `${team.logo_name
        ? `<img src="/team-logos/${encodeURIComponent(team.logo_name)}" alt="Logo ${escapeHtml(team.name)}">`
        : `<span>${escapeHtml(team.name.slice(0,2).toUpperCase())}</span>`}<div><p>TEAM CARD</p><h1>${escapeHtml(team.name)}</h1></div>`;
      const members = team.members.filter(member =>
        !search || `${member.member_name} ${member.member_code} ${member.position || ''} ${team.name}`
          .toLocaleLowerCase('id-ID').includes(search));
      const memberCard = member => `
        <article class="pass-member-card">
          <span class="pass-member-card-photo">${member.photo_name
            ? `<img src="/team-logos/${encodeURIComponent(member.photo_name)}" alt="Foto ${escapeHtml(member.member_name)}">`
            : escapeHtml(memberInitials(member.member_name))}</span>
          <span><small>${escapeHtml(roleName(member.member_type))}</small><strong>${escapeHtml(member.member_name)}</strong><b>${member.jersey_number === null ? escapeHtml(member.position || '—') : `#${escapeHtml(member.jersey_number)} · ${escapeHtml(member.position || '—')}`}</b></span>
          <span class="pass-member-actions">
            <a href="${escapeHtml(member.card_url)}" target="_blank" rel="noopener noreferrer">LIHAT ID CARD ↗</a>
            <button type="button" data-download-token="${escapeHtml(new URL(member.card_url,location.origin).searchParams.get('token')||'')}">UNDUH PNG</button>
            <label><input type="checkbox" data-pass-select value="${escapeHtml(new URL(member.card_url,location.origin).searchParams.get('token')||'')}" aria-label="Pilih ID Card ${escapeHtml(member.member_name)}"> PILIH</label>
          </span>
        </article>`;
      const roleLabels = { player: 'PEMAIN', staff: 'STAF' };
      const groups = activePassRole === 'all'
        ? Object.entries(roleLabels).map(([role, label]) =>
          [label, role === 'staff'
            ? members.filter(member => member.member_type === 'coach' || member.member_type === 'official')
            : members.filter(member => member.member_type === role)])
        : [[roleLabels[activePassRole], activePassRole === 'staff'
          ? members.filter(member => member.member_type === 'coach' || member.member_type === 'official')
          : members.filter(member => member.member_type === activePassRole)]];
      const visibleGroups = groups.filter(([, groupMembers]) => groupMembers.length > 0);
      $('#passMemberGrid').innerHTML = visibleGroups.length
        ? visibleGroups.map(([label, groupMembers]) => `
          <section class="pass-member-section">
            <div class="pass-member-section-heading">
              <h2>${escapeHtml(label)}</h2>
              <span>${groupMembers.length} ID CARD</span>
            </div>
            <div class="pass-member-group">${groupMembers.map(memberCard).join('')}</div>
          </section>`).join('')
        : '<p class="pass-error">Tidak ada anggota sesuai pencarian.</p>';
      $('#selectAllPassCards').checked=false;
      $('#downloadSelectedPassCards').disabled=true;
      return;
    }
    $('#passTeamDetail').hidden = true;
    $('#passDirectory').hidden = false;
    const search = $('#passTeamSearch')?.value.trim().toLocaleLowerCase('id-ID') || '';
    const teams = directoryState.teams.filter(team =>
        !search || `${team.name} ${team.members.map(member => member.member_name).join(' ')}`
          .toLocaleLowerCase('id-ID').includes(search));
    $('#passTeamGrid').innerHTML = teams.length
        ? teams.map(team => `
        <button class="pass-team-card" type="button" data-pass-team="${escapeHtml(team.id)}">
          ${team.logo_name
            ? `<img src="/team-logos/${encodeURIComponent(team.logo_name)}" alt="Logo ${escapeHtml(team.name)}">`
            : `<span>${escapeHtml(team.name.slice(0,2).toUpperCase())}</span>`}
          <strong>${escapeHtml(team.name)}</strong>
          <small>${team.members.length} ID CARD</small>
        </button>`).join('')
      : '<p class="pass-error">Belum ada ID Card yang aktif.</p>';
  }
  async function loadPass(passToken=token) {
    if(!/^[A-Za-z0-9_-]{43}$/.test(passToken)) throw new Error('Tautan kartu tidak valid atau tidak lengkap.');
    const response=await fetch(`/api/pass/card/${encodeURIComponent(passToken)}`,{
      credentials:'same-origin',cache:'no-store'
    });
    const data=await response.json();
    if(!response.ok) throw new Error(data.error||'Kartu tidak dapat dibuka.');
    render(data);
  }
  function render(passData) {
    const member=passData.member;
    window.__iflPassMember=member;
    const passHeading=passHeadingName(member.member_type);
    $('#passCardHeading').textContent=passHeading;
    $('#qrDialogHeading').textContent=`IFL ${passHeading}`;
    $('#passRole').textContent=roleName(member.member_type);
    $('#passName').textContent=member.member_name;
    $('#passTeam').textContent=member.team_name;
    const isStaff=member.member_type==='coach'||member.member_type==='official';
    $('#passPositionLabel').textContent=isStaff?'JABATAN':'POSITION';
    $('#passNumberDetail').hidden=isStaff;
    $('#passDetails').classList.toggle('staff',isStaff);
    $('#passPosition').textContent=member.position?.trim()||'—';
    $('#passCode').textContent=member.member_code;
    const categories=$('#passCategories');
    const categoryNames=Array.isArray(member.categories)?member.categories:[];
    categories.replaceChildren(...(categoryNames.length
      ? categoryNames.map(category=>{
        const chip=document.createElement('b');
        chip.textContent=category;
        return chip;
      })
      : [Object.assign(document.createElement('small'),{textContent:'Belum terdaftar'})]));
    const active=isPassActive(member);
    $('#passStatus').textContent=active?'ACTIVE':'INACTIVE';
    $('#passAccess').classList.toggle('inactive',!active);
    $('#passInitials').textContent=member.member_name.split(/\s+/).slice(0,2).map(part=>part[0]||'').join('').toUpperCase();
    $('#passNumber').textContent=member.jersey_number===null||member.jersey_number===undefined
      ? '—' : `#${member.jersey_number}`;
    if(member.photo_url) {
      $('#passPhoto').src=member.photo_url;
      $('#passPhoto').hidden=false;
      $('#passPhoto').addEventListener('error',()=>{
        $('#passPhoto').hidden=true;
        $('#passInitials').hidden=false;
      });
      $('#passInitials').hidden=true;
    }
    $('#passQr').src=passData.qr;
    $('#largeQr').src=passData.qr;
    $('#largeQrCode').textContent=member.member_code;
    $('#passLoading').hidden=true;
    $('#passContent').hidden=false;
  }
  function showQr() { $('#qrDialog').showModal(); }
  function loadImage(src) {
    return new Promise(async resolve=>{
      if(!src) return resolve(null);
      const image=new Image();
      let objectUrl='';
      image.onload=()=>{
        if(objectUrl) setTimeout(()=>URL.revokeObjectURL(objectUrl),1000);
        resolve(image);
      };
      image.onerror=()=>{
        if(objectUrl) URL.revokeObjectURL(objectUrl);
        resolve(null);
      };
      try {
        if(src.startsWith('data:')) {
          image.src=src;
          return;
        }
        const url=new URL(src,location.href);
        if(url.origin===location.origin) {
          const response=await fetch(url.href,{credentials:'same-origin',cache:'no-store'});
          if(!response.ok) throw new Error(`Gambar gagal dimuat (${response.status}).`);
          objectUrl=URL.createObjectURL(await response.blob());
          image.src=objectUrl;
          return;
        }
        image.crossOrigin='anonymous';
        image.src=url.href;
      } catch {
        resolve(null);
      }
    });
  }
  function roundRect(context,x,y,width,height,radius) {
    context.beginPath();
    context.roundRect ? context.roundRect(x,y,width,height,radius) : context.rect(x,y,width,height);
  }
  async function downloadCardPng() {
    const button=$('#downloadCard');
    if(button?.disabled) return;
    if(button){button.disabled=true;button.textContent='MENYIAPKAN PNG...';}
    try {
      if(document.fonts?.ready) await document.fonts.ready;
      const member=window.__iflPassMember;
      if(!member) return;
      const active=isPassActive(member);
      const canvas=document.createElement('canvas');
      canvas.width=1200;
      canvas.height=1000;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#090908';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      const gradient=ctx.createRadialGradient(170,560,20,170,560,620);
      gradient.addColorStop(0,'rgba(190,139,39,.24)');
      gradient.addColorStop(1,'rgba(9,9,8,0)');
      ctx.fillStyle=gradient;
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.strokeStyle='#d4ae55';
      ctx.lineWidth=2;
      roundRect(ctx,18,18,1164,964,24);
      ctx.stroke();
      const [logo,photo,qr]=await Promise.all([
        loadImage('/assets/ifl-event-logo.jpeg'),
        loadImage(member.photo_url),
        loadImage($('#passQr').src)
      ]);
      if(logo) {
        ctx.drawImage(logo,55,52,92,92);
      }
      ctx.fillStyle='#f4d67e';
      ctx.font='900 34px Saira Condensed, Arial';
      ctx.fillText('IFL EVENT',170,78);
      ctx.fillStyle='#c1b58f';
      ctx.font='700 13px Arial';
      ctx.fillText('OFFICIAL MEMBERSHIP',170,108);
      ctx.textAlign='right';
      ctx.fillStyle='#efc85f';
      ctx.font='900 38px Saira Condensed, Arial';
      ctx.fillText(passHeadingName(member.member_type),1145,78);
      ctx.fillStyle='#ded0a5';
      ctx.font='700 12px Arial';
      ctx.fillText('PLAY · COMPETE · BE A CHAMPION',1145,108);
      ctx.textAlign='left';
      ctx.strokeStyle='rgba(232,195,107,.45)';
      ctx.beginPath();
      ctx.moveTo(55,160);
      ctx.lineTo(1145,160);
      ctx.stroke();

      ctx.fillStyle='#17140d';
      roundRect(ctx,55,190,430,450,16);
      ctx.fill();
      ctx.strokeStyle='#d6ad4d';
      ctx.lineWidth=4;
      ctx.stroke();
      if(photo) {
        ctx.save();
        roundRect(ctx,65,200,410,430,10);
        ctx.clip();
        const scale=Math.max(410/photo.width,430/photo.height);
        const width=photo.width*scale;
        const height=photo.height*scale;
        ctx.drawImage(photo,65+(410-width)/2,200+(430-height)/2,width,height);
        ctx.restore();
      } else {
        ctx.fillStyle='#f2d578';
        ctx.textAlign='center';
        ctx.font='900 80px Saira Condensed, Arial';
        ctx.fillText(member.member_name.split(/\s+/).slice(0,2).map(p=>p[0]||'').join('').toUpperCase(),275,430);
        ctx.textAlign='left';
      }

      ctx.fillStyle=active?'#d6ad4d':'#ff8278';
      ctx.font='900 13px Arial';
      ctx.fillText('OFFICIAL MEMBER',530,205);
      ctx.fillStyle='#e5d6a7';
      ctx.font='800 14px Arial';
      ctx.fillText(roleName(member.member_type),530,238);
      ctx.fillStyle='#fff8e4';
      ctx.font='900 58px Saira Condensed, Arial';
      ctx.fillText(String(member.member_name).toUpperCase().slice(0,22),530,294);
      ctx.fillStyle='rgba(232,195,107,.14)';
      ctx.fillRect(530,320,615,72);
      ctx.fillStyle='#c6b789';
      ctx.font='900 12px Arial';
      ctx.fillText('TEAM',548,342);
      ctx.fillStyle='#f5e6b9';
      ctx.font='800 24px Saira Condensed, Arial';
      ctx.fillText(String(member.team_name||'—').toUpperCase().slice(0,38),548,375);

      ctx.fillStyle='rgba(255,255,255,.025)';
      ctx.strokeStyle='rgba(232,195,107,.25)';
      ctx.lineWidth=2;
      const isStaff=member.member_type==='coach'||member.member_type==='official';
      roundRect(ctx,530,414,isStaff?615:300,74,8); ctx.fill(); ctx.stroke();
      if(!isStaff) {
        roundRect(ctx,845,414,300,74,8); ctx.fill(); ctx.stroke();
      }
      ctx.fillStyle='#c6b789';
      ctx.font='900 12px Arial';
      ctx.fillText(isStaff?'JABATAN':'POSITION',548,438);
      if(!isStaff) ctx.fillText('JERSEY NO.',863,438);
      ctx.fillStyle='#f0d47c';
      ctx.font='800 23px Saira Condensed, Arial';
      ctx.fillText(String(member.position||'—').toUpperCase().slice(0,18),548,470);
      if(!isStaff) ctx.fillText(member.jersey_number===null||member.jersey_number===undefined?'—':`#${member.jersey_number}`,863,470);

      ctx.fillStyle='#c6b789';
      ctx.font='900 12px Arial';
      ctx.fillText('CATEGORIES',530,520);
      const categoryNames=Array.isArray(member.categories)&&member.categories.length?member.categories:['Belum terdaftar'];
      ctx.fillStyle='#f0d47c';
      ctx.font='700 17px Arial';
      ctx.fillText(categoryNames.join('  •  ').slice(0,70),530,548);
      ctx.fillStyle='#c6b789';
      ctx.font='900 12px Arial';
      ctx.fillText('MEMBER ID',530,586);
      ctx.fillStyle='#fff4d1';
      ctx.font='800 22px Saira Condensed, Arial';
      ctx.fillText(member.member_code,530,620);

      ctx.strokeStyle='rgba(232,195,107,.45)';
      ctx.beginPath();
      ctx.moveTo(55,805);
      ctx.lineTo(1145,805);
      ctx.stroke();
      if(qr) ctx.drawImage(qr,55,825,110,110);
      ctx.fillStyle='#c6b789';
      ctx.font='900 12px Arial';
      ctx.fillText('MEMBER QR',55,960);

      ctx.fillStyle=active?'#d6ad4d':'#ff8278';
      ctx.beginPath();
      ctx.arc(530,860,8,0,Math.PI*2);
      ctx.fill();
      ctx.fillStyle='#c6b789';
      ctx.font='900 12px Arial';
      ctx.fillText('MEMBERSHIP STATUS',552,850);
      ctx.fillStyle=active?'#f0cc61':'#ff8278';
      ctx.font='900 30px Saira Condensed, Arial';
      ctx.fillText(active?'ACTIVE':'INACTIVE',552,885);
      ctx.fillStyle='#eee3c5';
      ctx.font='800 12px Arial';
      ctx.fillText('OFFICIAL IFL MEMBERSHIP',552,915);

      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png',1));
      if(!blob) throw new Error('Gambar kartu gagal dibuat.');
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');
      const safeName=String(member.member_name||'member').replace(/[^A-Za-z0-9_-]+/g,'-').replace(/^-|-$/g,'').toLowerCase();
      link.href=url;
      link.download=`ifl-${member.member_type==='player'?'player':member.member_type==='coach'?'coach':'official'}-pass-${safeName||'member'}.png`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(error) {
      window.alert(error.message||'Gagal mengunduh kartu PNG.');
    } finally {
      if(button){button.disabled=false;button.textContent='UNDUH PNG KARTU';}
    }
  }
  async function downloadPassBatch(tokens) {
    if(!tokens.length||tokens.length>200||tokens.some(value=>!/^[A-Za-z0-9_-]{43}$/.test(value))) {
      throw new Error('Daftar ID Card untuk diunduh tidak valid.');
    }
    $('#passDirectory').hidden=true;
    $('#passTeamDetail').hidden=true;
    $('#passLoading').hidden=false;
    for(let index=0;index<tokens.length;index++){
      $('#passLoading').textContent=`MENYIAPKAN KARTU ${index+1} DARI ${tokens.length}...`;
      await loadPass(tokens[index]);
      await downloadCardPng();
    }
    $('#passLoading').hidden=true;
    $('#passContent').hidden=true;
    $('#passError').hidden=false;
    $('#passError').querySelector('strong').textContent='UNDUHAN SELESAI';
    $('#passErrorMessage').textContent=`${tokens.length} file PNG ID Card berhasil disiapkan.`;
  }
  function startPassDownload(tokens) {
    const valid=tokens.filter(value=>/^[A-Za-z0-9_-]{43}$/.test(value));
    if(!valid.length)return;
    const url=`/player-pass?batch=${encodeURIComponent(valid.join(','))}`;
    window.open(url,'_blank','noopener');
  }
  $('#enlargeQr').addEventListener('click',showQr);
  $('#showQr').addEventListener('click',showQr);
  $('#downloadCard').addEventListener('click',downloadCardPng);
  $('#closeQr').addEventListener('click',()=>$('#qrDialog').close());
  $('#qrDialog').addEventListener('click',event=>{
    if(event.target===event.currentTarget) event.currentTarget.close();
  });
  $('#passTeamSearch').addEventListener('input', () => {
    const teamDetailVisible = !$('#passTeamDetail').hidden;
    renderDirectory(teamDetailVisible ? stateActiveTeamId() : undefined);
  });
  $('#passMemberSearch').addEventListener('input', () => {
    renderDirectory(stateActiveTeamId());
  });
  document.querySelectorAll('[data-pass-role]').forEach(button => {
    button.addEventListener('click', () => {
      activePassRole = button.dataset.passRole;
      document.querySelectorAll('[data-pass-role]').forEach(item =>
        item.classList.toggle('active', item === button));
      renderDirectory(stateActiveTeamId());
    });
  });
  function stateActiveTeamId() {
    const heading = $('#passTeamHeading');
    if (!heading) return undefined;
    const teamName = heading.querySelector('h1')?.textContent || '';
    return directoryState?.teams.find(team =>
      team.name.toLocaleLowerCase('id-ID') === teamName.toLocaleLowerCase('id-ID')
    )?.id;
  }
  $('#passTeamGrid').addEventListener('click', event => {
    const button = event.target.closest('[data-pass-team]');
    if (button) renderDirectory(button.dataset.passTeam);
  });
  $('#passMemberGrid').addEventListener('click',event=>{
    const download=event.target.closest('[data-download-token]');
    if(download){startPassDownload([download.dataset.downloadToken]);return;}
    updatePassSelection();
  });
  $('#passMemberGrid').addEventListener('change',updatePassSelection);
  $('#selectAllPassCards').addEventListener('change',event=>{
    $('#passMemberGrid').querySelectorAll('[data-pass-select]').forEach(input=>{input.checked=event.target.checked;});
    updatePassSelection();
  });
  $('#downloadSelectedPassCards').addEventListener('click',()=>{
    const selected=[...$('#passMemberGrid').querySelectorAll('[data-pass-select]:checked')].map(input=>input.value);
    startPassDownload(selected);
  });
  function updatePassSelection(){
    const checkboxes=[...$('#passMemberGrid').querySelectorAll('[data-pass-select]')];
    const selected=checkboxes.filter(input=>input.checked);
    $('#downloadSelectedPassCards').disabled=!selected.length;
    $('#selectAllPassCards').checked=checkboxes.length>0&&selected.length===checkboxes.length;
  }
  $('#passDirectoryBack').addEventListener('click', () => renderDirectory());
  if(batchTokens.length){
    downloadPassBatch(batchTokens).catch(error=>{
      $('#passLoading').hidden=true;
      $('#passErrorMessage').textContent=error.message;
      $('#passError').hidden=false;
    });
  } else if (token) {
    loadPass().catch(error=>{
      $('#passLoading').hidden=true;
      $('#passErrorMessage').textContent=error.message;
      $('#passError').hidden=false;
    });
  } else {
    loadDirectory().catch(error=>{
      $('#passLoading').hidden=true;
      $('#passErrorMessage').textContent=error.message;
      $('#passError').hidden=false;
    });
  }
})();
