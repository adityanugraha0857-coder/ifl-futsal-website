(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const token = new URLSearchParams(location.search).get('token') || '';
  const roleName = role => ({player:'PLAYER',coach:'COACH',official:'OFFICIAL'}[role]||'MEMBER');
  const isPassActive = member => member.status==='active'&&member.source_valid&&Boolean(member.card_enabled);
  async function loadPass() {
    if(!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Tautan kartu tidak valid atau tidak lengkap.');
    const response=await fetch(`/api/pass/card/${encodeURIComponent(token)}`,{
      credentials:'same-origin',cache:'no-store'
    });
    const data=await response.json();
    if(!response.ok) throw new Error(data.error||'Kartu tidak dapat dibuka.');
    render(data);
  }
  function render(passData) {
    const member=passData.member;
    $('#passRole').textContent=roleName(member.member_type);
    $('#passName').textContent=member.member_name;
    $('#passTeam').textContent=member.team_name;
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
  $('#enlargeQr').addEventListener('click',showQr);
  $('#showQr').addEventListener('click',showQr);
  $('#closeQr').addEventListener('click',()=>$('#qrDialog').close());
  $('#qrDialog').addEventListener('click',event=>{
    if(event.target===event.currentTarget) event.currentTarget.close();
  });
  loadPass().catch(error=>{
    $('#passLoading').hidden=true;
    $('#passErrorMessage').textContent=error.message;
    $('#passError').hidden=false;
  });
})();
