(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const icon = name => {
    const paths = {
      calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
      trophy: '<path d="M8 21h8m-4-4v4m-6-17h12v5a6 6 0 0 1-12 0V4Zm0 2H3v2a5 5 0 0 0 5 5m8-7h5v2a5 5 0 0 1-5 5"/>'
    };
    return `<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" focusable="false">${paths[name]}</svg>`;
  };
  const capitalizeWords = value => String(value ?? '').trim().toLocaleLowerCase('id-ID')
    .replace(/(^|[\s'-])(\p{L})/gu, (_, separator, letter) => separator + letter.toLocaleUpperCase('id-ID'));
  const formatDate = value => {
    if (!value) return 'Tanggal menyusul';
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('id-ID', { day:'2-digit', month:'short', year:'numeric' }).format(date);
  };
  const eventId = location.pathname.split('/').filter(Boolean).at(-1);
  let eventCategories = [];
  let matches = [];
  let participants = [];
  let leaderboard = {};
  let standings = {};
  let eventTitle = '';
  let selectedCategory = '';
  let standingsCategory = 'all';
  let selectedDate = 'all';

  function setEventSeo(event) {
    const title = `${event.title} — Jadwal & Hasil | IFL Event`;
    const description = event.description
      ? `${event.description} Jadwal, hasil, dan peserta ${event.title}.`
      : `Jadwal, hasil, dan peserta ${event.title} IFL Event Pontianak.`;
    document.title = title;
    const setMeta = (selector, attribute, value) => {
      let element = document.querySelector(selector);
      if (!element) {
        element = document.createElement('meta');
        document.head.appendChild(element);
      }
      element.setAttribute(attribute, value);
    };
    setMeta('meta[name="description"]', 'content', description.slice(0, 160));
    setMeta('meta[property="og:title"]', 'content', title);
    setMeta('meta[property="og:description"]', 'content', description.slice(0, 200));
    const canonicalUrl = `${location.origin}/event/${encodeURIComponent(eventId)}`;
    let canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) canonical.setAttribute('href', canonicalUrl);
    setMeta('meta[property="og:url"]', 'content', canonicalUrl);

    let jsonLd = document.querySelector('script[data-event-jsonld]');
    if (!jsonLd) {
      jsonLd = document.createElement('script');
      jsonLd.type = 'application/ld+json';
      jsonLd.dataset.eventJsonld = 'true';
      document.head.appendChild(jsonLd);
    }
    jsonLd.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'SportsEvent',
      name: event.title,
      description: description,
      startDate: event.start_date,
      endDate: event.end_date || event.start_date,
      eventStatus: 'https://schema.org/EventScheduled',
      location: {
        '@type': 'Place',
        name: event.location || 'Pontianak',
        address: 'Pontianak, Kalimantan Barat, Indonesia'
      },
      organizer: {
        '@type': 'Organization',
        name: 'IFL Event'
      }
    });
  }

  function teamIdentity(team, logo) {
    const initials = String(team || '?').trim().split(/\s+/).slice(0, 2).map(word => word[0] || '').join('').toLocaleUpperCase('id-ID');
    return `<span class="team-identity"><span class="team-mark">${escapeHtml(initials)}${logo ? `<img class="team-logo" src="/team-logos/${encodeURIComponent(logo)}" alt="" aria-hidden="true">` : ''}</span><span>${escapeHtml(team)}</span></span>`;
  }
  function rosterSide(team, players = [], officials = []) {
    const playerList = players.length
      ? `<ul>${players.map(player => `<li class="lineup-player">${player.photo ? `<img src="/team-logos/${encodeURIComponent(player.photo)}" alt="">` : ''}<span>${player.number == null ? '' : `<b>#${escapeHtml(player.number)}</b> `}${escapeHtml(player.name)}${player.position ? `<small>${escapeHtml(player.position)}</small>` : ''}</span></li>`).join('')}</ul>`
      : '<p class="roster-empty">Belum ada data pemain.</p>';
    const officialList = officials.length
      ? `<ul>${officials.map(official => `<li class="lineup-player">${official.photo ? `<img src="/team-logos/${encodeURIComponent(official.photo)}" alt="">` : ''}<span>${escapeHtml(official.name)}<small>${escapeHtml(official.role)}${official.position ? ` · ${escapeHtml(official.position)}` : ''}</small></span></li>`).join('')}</ul>`
      : '<p class="roster-empty">Belum ada data ofisial.</p>';
    return `<section class="roster-side"><h4>${escapeHtml(team)}</h4><div class="roster-columns"><div><b>PEMAIN</b>${playerList}</div><div><b>OFISIAL</b>${officialList}</div></div></section>`;
  }
  function matchCard(match) {
    const hasScore = match.home_score !== null && match.home_score !== undefined && match.away_score !== null && match.away_score !== undefined;
    const hasPenaltyScore = match.home_penalty_score !== null && match.home_penalty_score !== undefined &&
      match.away_penalty_score !== null && match.away_penalty_score !== undefined;
    const score = hasScore ? `${Number(match.home_score)} <span class="versus">:</span> ${Number(match.away_score)}` : '<span class="versus">VS</span>';
    const penaltyScore = hasPenaltyScore
      ? `<small class="penalty-score">Penalti ${Number(match.home_penalty_score)} : ${Number(match.away_penalty_score)}</small>`
      : '';
    const homePlayers = match.lineups?.home || [];
    const awayPlayers = match.lineups?.away || [];
    const homeOfficials = match.officials?.home || [];
    const awayOfficials = match.officials?.away || [];
    const hasRoster = homePlayers.length || awayPlayers.length || homeOfficials.length || awayOfficials.length;
    const matchInfo = `${match.event_category ? `${match.event_category} · ` : ''}${match.round_name || 'Pertandingan'}`;
    return `<article class="match-entry">
      <button class="match-row" type="button" data-match-id="${match.id}" aria-label="Detail pertandingan ${escapeHtml(match.home_team)} melawan ${escapeHtml(match.away_team)}">
        <span class="match-date"><span class="match-date-item">${icon('calendar')}<strong>${escapeHtml(formatDate(match.match_date))}</strong></span><span class="match-date-item">${icon('clock')}<span>${escapeHtml(match.match_time || 'Waktu menyusul')}</span></span></span>
        <span><span class="match-main"><span class="team team-home">${teamIdentity(match.home_team,match.home_logo)}</span><span class="score">${score}${penaltyScore}</span><span class="team team-away">${teamIdentity(match.away_team,match.away_logo)}</span></span>
        <span class="match-details"><span class="match-info-line">${icon('trophy')}<span>${escapeHtml(matchInfo)}</span></span>${match.venue ? `<span class="match-info-line">${icon('pin')}<span>${escapeHtml(match.venue)}</span></span>` : ''}</span>
        <span class="match-open-hint">Detail pertandingan ↗</span></span>
        <span class="match-state">${escapeHtml(match.status || (hasScore ? 'Selesai' : 'Terjadwal'))}<small>${escapeHtml(match.round_name || '')}</small></span>
      </button>
      ${hasRoster ? `<details class="match-roster-details"><summary>Lineup & ofisial tim</summary><div class="match-roster-grid">${rosterSide(match.home_team,homePlayers,homeOfficials)}${rosterSide(match.away_team,awayPlayers,awayOfficials)}</div></details>` : ''}
    </article>`;
  }
  function matchTeamEvents(scorers = [], cards = []) {
    const scorerTotals = new Map();
    scorers.forEach(scorer => {
      const key = scorer.player_id == null
        ? `${scorer.name || ''}#${scorer.number ?? ''}#${scorer.own_goal ? 'own' : 'regular'}`
        : `${scorer.player_id}#${scorer.own_goal ? 'own' : 'regular'}`;
      const existing = scorerTotals.get(key);
      if (existing) existing.goals += Math.max(0, Number(scorer.goals) || 0);
      else scorerTotals.set(key, { ...scorer, goals: Math.max(0, Number(scorer.goals) || 0) });
    });
    const scorerList = scorers.length
      ? `<section class="match-team-event-group"><h3>PENCETAK GOL</h3><ul>${[...scorerTotals.values()].map(scorer => `<li class="match-goal-scorer">
          <span>${escapeHtml(scorer.name)}${scorer.number == null ? '' : ` <small>#${escapeHtml(scorer.number)}</small>`}${scorer.own_goal ? ' <small class="match-goal-own-goal">OG</small>' : ''}</span>
          <span class="match-goal-icons" role="img" aria-label="${Math.min(99, scorer.goals)} gol${scorer.own_goal ? ' bunuh diri' : ''}">${Array.from({ length: Math.min(99, scorer.goals) }, () => '<span aria-hidden="true">⚽</span>').join('')}</span>
        </li>`).join('')}</ul></section>`
      : '';
    const cardList = cards.length
      ? `<section class="match-team-event-group"><h3>KARTU</h3><ul>${cards.map(card => `<li>
          <span class="match-card-icon ${card.type === 'red' ? 'red' : 'yellow'}" aria-hidden="true"></span>
          <span>${escapeHtml(card.name)}${card.number == null ? '' : ` <small>#${escapeHtml(card.number)}</small>`}</span>
          <b class="match-card-type ${card.type === 'red' ? 'red' : 'yellow'}">${card.type === 'red' ? 'Merah' : 'Kuning'}</b>
        </li>`).join('')}</ul></section>`
      : '';
    return scorerList || cardList
      ? `<div class="match-detail-team-events">${scorerList}${cardList}</div>`
      : '';
  }
  function showMatchDetail(matchId) {
    const match = matches.find(item => item.id === Number(matchId));
    if (!match) return;
    const hasScore = match.home_score !== null && match.home_score !== undefined &&
      match.away_score !== null && match.away_score !== undefined;
    const hasPenaltyScore = match.home_penalty_score !== null && match.home_penalty_score !== undefined &&
      match.away_penalty_score !== null && match.away_penalty_score !== undefined;
    const scorers = match.scorers || { home: [], away: [] };
    const cards = match.cards || { home: [], away: [] };
    const homeScorers = scorers.home || [];
    const awayScorers = scorers.away || [];
    const homeCards = cards.home || [];
    const awayCards = cards.away || [];
    const hasMatchEvents = homeScorers.length || awayScorers.length || homeCards.length || awayCards.length;
    const manOfMatch = match.man_of_match;
    $('#matchDetailContent').innerHTML = `
      <p class="eyebrow">${escapeHtml(match.event_category || match.event_title || 'DETAIL PERTANDINGAN')}</p>
      <div class="match-detail-meta">
        <span>${icon('calendar')}<span>${escapeHtml(formatDate(match.match_date))}</span></span>
        <span>${icon('clock')}<span>${escapeHtml(match.match_time || 'Waktu menyusul')}</span></span>
        ${match.venue ? `<span>${icon('pin')}<span>${escapeHtml(match.venue)}</span></span>` : ''}
      </div>
      <div class="match-detail-scoreboard">
        <div class="match-detail-team">
          ${teamIdentity(match.home_team,match.home_logo)}
          ${matchTeamEvents(homeScorers,homeCards)}
        </div>
        <strong>${hasScore ? `${Number(match.home_score)} <span>:</span> ${Number(match.away_score)}` : 'VS'}${hasPenaltyScore ? `<small class="penalty-score">Penalti ${Number(match.home_penalty_score)} : ${Number(match.away_penalty_score)}</small>` : ''}</strong>
        <div class="match-detail-team">
          ${teamIdentity(match.away_team,match.away_logo)}
          ${matchTeamEvents(awayScorers,awayCards)}
        </div>
      </div>
      ${hasMatchEvents ? '' : '<p class="match-event-empty">Belum ada pencetak gol atau kartu yang tercatat.</p>'}
      ${manOfMatch ? `<div class="match-man-of-match">
        ${manOfMatch.photo ? `<img src="/team-logos/${encodeURIComponent(manOfMatch.photo)}" alt="Foto ${escapeHtml(manOfMatch.name)}">` : '<span class="match-man-of-match-placeholder" aria-hidden="true">MOTM</span>'}
        <div><small>MAN OF THE MATCH</small><strong>${escapeHtml(manOfMatch.name)}${manOfMatch.number == null ? '' : ` <span>#${escapeHtml(manOfMatch.number)}</span>`}</strong></div>
      </div>` : ''}
      <p class="match-detail-status">${escapeHtml(match.status || (hasScore ? 'Selesai' : 'Terjadwal'))}${match.round_name ? ` · ${escapeHtml(match.round_name)}` : ''}</p>
      `;
    $('#matchDetailDialog').showModal();
  }
  function groupedMatches(items, renderCard, cardContainerClass, descending = false) {
    const days = new Map();
    items.forEach(match => {
      const date = match.match_date || '';
      const category = String(match.event_category || '').trim() || 'Kategori umum';
      if (!days.has(date)) days.set(date, new Map());
      const categories = days.get(date);
      if (!categories.has(category)) categories.set(category, []);
      categories.get(category).push(match);
    });
    return [...days.entries()]
      .sort(([dateA], [dateB]) => dateA.localeCompare(dateB) * (descending ? -1 : 1))
      .map(([date, categories]) => `<section class="match-day-group">
        <h3 class="match-group-date">${escapeHtml(formatDate(date))}</h3>
        ${[...categories.entries()].sort(([categoryA], [categoryB]) => categoryA.localeCompare(categoryB, 'id'))
          .map(([category, grouped]) => `<section class="match-category-group">
            <h4 class="match-group-category">${escapeHtml(category)}</h4>
            <div class="${cardContainerClass}">${grouped.map(renderCard).join('')}</div>
          </section>`).join('')}
      </section>`).join('');
  }
  function render() {
    const categoryMatches = matches.filter(match => !selectedCategory || match.event_category === selectedCategory);
    renderDateFilters(categoryMatches);
    const filtered = categoryMatches.filter(match => selectedDate === 'all' || match.match_date === selectedDate)
      .sort((a,b) => (a.match_date+a.match_time).localeCompare(b.match_date+b.match_time));
    $('#matchSummary').textContent = `${filtered.length} pertandingan${selectedCategory ? ` · ${selectedCategory}` : ''}${selectedDate !== 'all' ? ` · ${formatDate(selectedDate)}` : ''}`;
    $('#matchList').innerHTML = filtered.length
      ? groupedMatches(filtered, matchCard, 'match-category-matches')
      : '<div class="empty-state">Belum ada jadwal pertandingan pada kategori ini.</div>';
    $$('.team-logo').forEach(image => image.addEventListener('error', () => image.hidden = true, { once: true }));
    renderParticipants();
    renderLeaderboard();
    renderStandings();
  }
  function renderStandings() {
    const isStudentSeriesSeven = IFLPlayoff.normalizeName(eventTitle).includes('iflstudentseries7');
    const playoffCategories = isStudentSeriesSeven
      ? eventCategories.filter(category => IFLPlayoff.buildPlayoffPlan(category, standings[category]?.find(group => group.name === 'Liga')?.teams || []))
      : [];
    const categories = standingsCategory === 'all'
      ? [...new Set([...Object.keys(standings), ...playoffCategories])]
      : standingsCategory ? [standingsCategory] : [];
    const content = categories.length ? categories.map(category => {
      const published = standings[category] || [];
      const league = published.find(group => group.name === 'Liga');
      const rows = league?.teams || [];
      const table = rows.length ? `<section class="league-category-table">
        ${categories.length > 1 ? `<h3>${escapeHtml(category)}</h3>` : ''}
        <div class="league-table-wrap"><table class="league-table">
      <thead><tr><th>POS</th><th>TIM</th><th>MAIN</th><th>M</th><th>S</th><th>K</th><th>GM</th><th>GK</th><th>SG</th><th>POIN</th></tr></thead>
      <tbody>${rows.map((team, index) => `<tr>
        <td><b>${index + 1}</b></td><th scope="row">${escapeHtml(team.team)}</th>
        <td>${team.played}</td><td>${team.wins}</td><td>${team.draws}</td><td>${team.losses}</td>
        <td>${team.goals_for}</td><td>${team.goals_against}</td><td>${team.goal_difference}</td><td><b>${team.points}</b></td>
      </tr>`).join('')}</tbody>
    </table></div></section>` : `<section class="league-category-table">${categories.length > 1 ? `<h3>${escapeHtml(category)}</h3>` : ''}<div class="empty-state">Klasemen kategori ${escapeHtml(category)} belum dipublikasikan.</div></section>`;
      const categoryMatches = matches.filter(match => match.event_category === category && match.phase === 'knockout');
      const playoffMatches = categoryMatches.filter(match => isPlayoffRound(match.round_name));
      const thirdPlaceMatch = categoryMatches.find(match => isThirdPlaceRound(match.round_name));
      const basePlan = isStudentSeriesSeven ? IFLPlayoff.buildPlayoffPlan(category, rows) : null;
      const plan = basePlan ? IFLPlayoff.resolvePlayoffResults(basePlan, playoffMatches) : null;
      const knockout = categoryMatches.filter(match =>
        !isPlayoffRound(match.round_name) && !isThirdPlaceRound(match.round_name)
      )
        .sort((a, b) => {
          const roundA = a.bracket_round == null ? Number.MAX_SAFE_INTEGER : Number(a.bracket_round);
          const roundB = b.bracket_round == null ? Number.MAX_SAFE_INTEGER : Number(b.bracket_round);
          return roundA - roundB ||
            Number(a.bracket_position || 0) - Number(b.bracket_position || 0) ||
            (a.match_date + a.match_time).localeCompare(b.match_date + b.match_time);
        });
      const playoff = plan ? renderPlayoff(plan, playoffMatches) : '';
      return `${table}${playoff}${renderKnockout(knockout, plan, category, thirdPlaceMatch)}`;
    }).join('') : '<div class="empty-state">Klasemen belum tersedia. Admin belum mempublikasikannya atau belum ada hasil fase liga.</div>';
    $('#standingsContent').innerHTML = content;
  }
  function renderPlayoff(plan, existingMatches) {
    const heading = `<section class="event-playoff-phase"><h3>FASE PLAYOFF</h3>`;
    if (!plan.fixtures.length) {
      return `${heading}<p class="empty-state">${escapeHtml(plan.warning || 'Jadwal playoff belum tersedia.')}</p></section>`;
    }
    const dates = [...new Set(existingMatches.map(match => match.match_date).filter(Boolean))].sort();
    const dateLabel = dates.length === 1
      ? formatDate(dates[0])
      : dates.length > 1
        ? `${formatDate(dates[0])} — ${formatDate(dates[dates.length - 1])}`
        : formatDate(plan.date);
    const cards = plan.fixtures.map(fixture => {
      const actual = existingMatches.find(match => {
        const home = IFLPlayoff.normalizeName(match.home_team);
        const away = IFLPlayoff.normalizeName(match.away_team);
        return (home === IFLPlayoff.normalizeName(fixture.homeTeam) &&
          away === IFLPlayoff.normalizeName(fixture.awayTeam)) ||
          (home === IFLPlayoff.normalizeName(fixture.awayTeam) &&
            away === IFLPlayoff.normalizeName(fixture.homeTeam));
      });
      const reversed = actual &&
        IFLPlayoff.normalizeName(actual.home_team) === IFLPlayoff.normalizeName(fixture.awayTeam);
      const homeScore = actual ? (reversed ? actual.away_score : actual.home_score) : null;
      const awayScore = actual ? (reversed ? actual.home_score : actual.away_score) : null;
      const homePenaltyScore = actual ? (reversed ? actual.away_penalty_score : actual.home_penalty_score) : null;
      const awayPenaltyScore = actual ? (reversed ? actual.home_penalty_score : actual.away_penalty_score) : null;
      const score = homeScore == null || awayScore == null
        ? 'VS' : `${Number(homeScore)} : ${Number(awayScore)}`;
      const penaltyScore = homePenaltyScore == null || awayPenaltyScore == null
        ? '' : `<small>Penalti ${Number(homePenaltyScore)} : ${Number(awayPenaltyScore)}</small>`;
      const time = actual?.match_time || fixture.time;
      const status = actual?.status || (actual ? 'Terjadwal' : 'Belum dimainkan');
      return `<article class="event-playoff-match">
        <div class="event-playoff-match-head"><span>PLAYOFF ${fixture.number}</span><time>${escapeHtml(time)}</time></div>
        <div class="event-playoff-teams">
          <div class="event-playoff-team"><small>PERINGKAT ${fixture.homeRank}</small><strong>${escapeHtml(fixture.homeTeam)}</strong></div>
          <b class="event-playoff-vs">${score}${penaltyScore}</b>
          <div class="event-playoff-team"><small>PERINGKAT ${fixture.awayRank}</small><strong>${escapeHtml(fixture.awayTeam)}</strong></div>
        </div>
        <div class="event-playoff-result"><span>${escapeHtml(status)}</span></div>
      </article>`;
    }).join('');
    const notes = [plan.warning, plan.adjustment].filter(Boolean)
      .map(note => `<p class="event-playoff-note">${escapeHtml(note)}</p>`).join('');
    return `${heading}<p class="event-playoff-date">${escapeHtml(dateLabel)}</p>${notes}<div class="event-playoff-grid">${cards}</div></section>`;
  }
  function isPlayoffRound(roundName) {
    return IFLPlayoff.normalizeName(roundName).startsWith('playoff');
  }
  function isThirdPlaceRound(roundName) {
    return ['perebutanjuara3', 'juara3', 'thirdplace', 'thirdplaceplayoff']
      .includes(IFLPlayoff.normalizeName(roundName));
  }
  function getLoser(match) {
    if (!match || match.home_score == null || match.away_score == null) return null;
    const homeScore = Number(match.home_score);
    const awayScore = Number(match.away_score);
    const homePenalty = match.home_penalty_score == null ? null : Number(match.home_penalty_score);
    const awayPenalty = match.away_penalty_score == null ? null : Number(match.away_penalty_score);
    const homeWon = homeScore === awayScore
      ? homePenalty != null && awayPenalty != null && homePenalty !== awayPenalty && homePenalty > awayPenalty
      : homeScore > awayScore;
    if (homeScore === awayScore && (homePenalty == null || awayPenalty == null || homePenalty === awayPenalty)) {
      return null;
    }
    return homeWon ? match.away_team : match.home_team;
  }
  function renderKnockout(knockout, plan, category, actualThirdPlace) {
    if (!knockout.length && !plan?.knockoutRounds?.length && !actualThirdPlace) {
      return '<section class="event-bracket"><h3>FASE KNOCKOUT</h3><div class="empty-state">Bagan knockout belum tersedia pada kategori ini.</div></section>';
    }
    const bracketRounds = getKnockoutDisplayRounds(knockout, plan);
    const semifinals = knockout.filter(match =>
      IFLPlayoff.normalizeName(match.round_name).startsWith('semifinal')
    );
    const thirdPlace = actualThirdPlace
      ? {
        home: actualThirdPlace.home_team,
        away: actualThirdPlace.away_team,
        homeScore: actualThirdPlace.home_score,
        awayScore: actualThirdPlace.away_score,
        homePenaltyScore: actualThirdPlace.home_penalty_score,
        awayPenaltyScore: actualThirdPlace.away_penalty_score
      }
      : plan?.thirdPlaceFixture
        ? {
          ...plan.thirdPlaceFixture,
          home: getLoser(semifinals[0]) || plan.thirdPlaceFixture.home,
          away: getLoser(semifinals[1]) || plan.thirdPlaceFixture.away
        }
        : null;
    const bracket = renderKnockoutBracket(bracketRounds, category, thirdPlace);
    const bracketContent = bracket || renderKnockoutFallback(bracketRounds, thirdPlace);
    const notice = knockout.length || plan?.fixtures.length || !plan?.warning
      ? '' : `<p class="event-playoff-note">${escapeHtml(plan.warning)}</p>`;
    return `<section class="event-bracket"><h3>FASE KNOCKOUT · SISTEM GUGUR</h3>${notice}
      <div class="${bracket ? 'event-bracket-scroll' : 'event-knockout-fallback-wrap'}">${bracketContent}</div>
    </section>`;
  }
  function renderKnockoutFallback(rounds, thirdPlace) {
    const displayRounds = [...rounds];
    if (thirdPlace) {
      displayRounds.push({ name: 'Perebutan Juara 3', fixtures: [thirdPlace] });
    }
    return `<div class="event-knockout-fallback">${displayRounds.map(round => `
      <section class="event-knockout-fallback-round"><h4>${escapeHtml(round.name)}</h4>
        ${round.fixtures.map(fixture => {
          const homeScore = formatKnockoutScore(fixture.homeScore, fixture.homePenaltyScore);
          const awayScore = formatKnockoutScore(fixture.awayScore, fixture.awayPenaltyScore);
          const score = homeScore === '' && awayScore === '' ? 'VS' : `${homeScore} : ${awayScore}`;
          return `<article class="event-knockout-fallback-match"><span>${escapeHtml(fixture.home || 'Menunggu pemenang')}</span><b>${score}</b><span>${escapeHtml(fixture.away || 'Menunggu pemenang')}</span></article>`;
        }).join('')}
      </section>`).join('')}</div>`;
  }
  function getKnockoutDisplayRounds(matchesInBracket, plan) {
    const rounds = new Map();
    matchesInBracket.forEach(match => {
      const name = String(match.round_name || 'Babak Gugur').trim() || 'Babak Gugur';
      if (!rounds.has(name)) rounds.set(name, []);
      rounds.get(name).push(match);
    });
    const actualRounds = [...rounds.entries()].map(([name, fixtures]) => ({
      name,
      fixtures: fixtures.map(match => ({
        home: match.home_team,
        away: match.away_team,
        homeScore: match.home_score,
        awayScore: match.away_score,
        homePenaltyScore: match.home_penalty_score,
        awayPenaltyScore: match.away_penalty_score,
        status: match.status || 'Terjadwal',
        bracketPosition: match.bracket_position
      }))
    }));
    if (!plan?.knockoutRounds?.length) return actualRounds;

    return plan.knockoutRounds.map(round => {
      const actual = actualRounds.find(item =>
        IFLPlayoff.normalizeName(item.name) === IFLPlayoff.normalizeName(round.name)
      );
      if (!actual) return round;
      return {
        ...round,
        fixtures: round.fixtures.map((fixture, index) => {
          const result = actual.fixtures.find(match => Number(match.bracketPosition) === index + 1) ||
            actual.fixtures[index];
          if (!result) return fixture;
          const hasScore = result.homeScore != null || result.awayScore != null;
          const hasResolvedParticipants = ![fixture.home, fixture.away].some(team =>
            /^(pemenang|kalah)\b/i.test(String(team || '').trim())
          );
          const usePlannedParticipants = !hasScore && hasResolvedParticipants;
          return {
            ...fixture,
            ...result,
            ...(usePlannedParticipants ? { home: fixture.home, away: fixture.away } : {})
          };
        })
      };
    });
  }
  function renderKnockoutBracket(rounds, category, thirdPlace) {
    const bracketSize = (rounds[0]?.fixtures.length || 0) * 2;
    const bracketRoundCount = Math.log2(bracketSize);
    if (!Number.isInteger(bracketRoundCount) || bracketSize < 2 || bracketSize > 64 ||
        rounds.length !== bracketRoundCount) return '';

    const cardWidth = 220;
    const cardHeight = 62;
    const margin = 24;
    const columnStep = 254;
    const slotHeight = 64;
    const top = 72;
    const finalRound = rounds.length - 1;
    const finalX = margin + finalRound * columnStep;
    const leftX = roundIndex => margin + roundIndex * columnStep;
    const centerY = (roundIndex, matchIndex) => {
      if (roundIndex === finalRound) return top + slotHeight * (bracketSize / 2);
      const span = bracketSize / rounds[roundIndex].fixtures.length;
      return top + slotHeight * (matchIndex * span + span / 2);
    };
    const finalY = centerY(finalRound, 0);
    const thirdPlaceY = finalY + cardHeight + 42;
    const width = margin * 2 + finalRound * columnStep + cardWidth;
    const height = Math.max(
      top + bracketSize * slotHeight + 24,
      thirdPlace ? thirdPlaceY + cardHeight / 2 + 24 : 0
    );
    const roundLabels = rounds.map((round, index) => {
      return `<text class="knockout-round-label" x="${leftX(index) + cardWidth / 2}" y="34" text-anchor="middle">${escapeHtml(round.name)}</text>`;
    }).join('');

    const connectors = [];
    for (let roundIndex = 0; roundIndex < finalRound; roundIndex++) {
      const current = rounds[roundIndex].fixtures;
      const next = rounds[roundIndex + 1].fixtures;
      for (let index = 0; index < next.length; index++) {
        const first = index * 2;
        const second = first + 1;
        const joinX = leftX(roundIndex) + cardWidth + (columnStep - cardWidth) / 2;
        const y1 = centerY(roundIndex, first);
        const y2 = centerY(roundIndex, second);
        const nextY = centerY(roundIndex + 1, index);
        connectors.push(`<path d="M ${leftX(roundIndex) + cardWidth} ${y1} H ${joinX} V ${y2} M ${joinX} ${nextY} H ${leftX(roundIndex + 1)}"/>`);
      }
    }

    const cards = [];
    rounds.forEach((round, roundIndex) => {
      const fixtures = round.fixtures;
      fixtures.forEach((fixture, index) => {
        cards.push(renderKnockoutMatch(
          category, round, fixture, leftX(roundIndex), centerY(roundIndex, index),
          cardWidth, cardHeight, roundIndex === finalRound
        ));
      });
    });
    const thirdPlaceCard = thirdPlace
      ? `<text class="knockout-round-label knockout-third-place-label" x="${finalX + cardWidth / 2}" y="${thirdPlaceY - cardHeight / 2 - 12}" text-anchor="middle">PEREBUTAN JUARA 3</text>
        ${renderKnockoutMatch(category, { name: 'Perebutan Juara 3' }, thirdPlace, finalX, thirdPlaceY, cardWidth, cardHeight, false, true)}`
      : '';
    return `<svg class="event-knockout-svg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Bagan knockout kategori ${escapeHtml(category)}, ${bracketSize} tim">
      <title>Bagan knockout ${escapeHtml(category)} · ${bracketSize} tim</title>
      ${roundLabels}<g class="knockout-connectors">${connectors.join('')}</g>${cards.join('')}${thirdPlaceCard}
    </svg>`;
  }
  function renderKnockoutMatch(category, round, fixture, x, center, width, height, isFinal = false, isThirdPlace = false) {
    const y = center - height / 2;
    const className = isFinal
      ? 'knockout-match-card knockout-match-final'
      : isThirdPlace ? 'knockout-match-card knockout-match-third-place' : 'knockout-match-card';
    const homeScore = formatKnockoutScore(fixture.homeScore, fixture.homePenaltyScore);
    const awayScore = formatKnockoutScore(fixture.awayScore, fixture.awayPenaltyScore);
    const home = String(fixture.home || 'Menunggu pemenang');
    const away = String(fixture.away || 'Menunggu pemenang');
    const label = `${round.name}: ${home} melawan ${away}`;
    const id = `knockout-${IFLPlayoff.normalizeName(category)}-${IFLPlayoff.normalizeName(round.name)}-${x}-${Math.round(center)}`;
    return `<g class="${className}" role="group" aria-label="${escapeHtml(label)}">
      <title>${escapeHtml(label)}</title>
      <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="9"/>
      <rect class="knockout-match-accent" x="${x}" y="${y}" width="5" height="${height}" rx="2"/>
      <line class="knockout-match-divider" x1="${x + 8}" y1="${center}" x2="${x + width - 8}" y2="${center}"/>
      <clipPath id="${id}-home"><rect x="${x + 14}" y="${y + 3}" width="${width - 63}" height="25"/></clipPath>
      <clipPath id="${id}-away"><rect x="${x + 14}" y="${center + 3}" width="${width - 63}" height="25"/></clipPath>
      <text class="knockout-team-name" clip-path="url(#${id}-home)" x="${x + 14}" y="${y + 22}">${escapeHtml(home)}</text>
      <text class="knockout-team-name" clip-path="url(#${id}-away)" x="${x + 14}" y="${center + 22}">${escapeHtml(away)}</text>
      <text class="knockout-team-score" x="${x + width - 13}" y="${y + 22}" text-anchor="end">${homeScore}</text>
      <text class="knockout-team-score" x="${x + width - 13}" y="${center + 22}" text-anchor="end">${awayScore}</text>
    </g>`;
  }
  function formatKnockoutScore(score, penaltyScore) {
    return score == null ? '' : `${Number(score)}${penaltyScore == null ? '' : ` (${Number(penaltyScore)})`}`;
  }
  function renderCategories() {
    const buttons = eventCategories.map(category => `<button class="filter${category === selectedCategory ? ' active' : ''}" type="button" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join('');
    ['#eventCategoryFilters', '#participantCategoryFilters', '#leaderboardCategoryFilters']
      .forEach(selector => {
        $(selector).innerHTML = buttons;
        $(selector).hidden = !eventCategories.length;
      });
    const standingsButtons = `<button class="filter${standingsCategory === 'all' ? ' active' : ''}" type="button" data-category="all">SEMUA KATEGORI</button>` +
      eventCategories.map(category => `<button class="filter${standingsCategory === category ? ' active' : ''}" type="button" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join('');
    $('#standingsCategoryFilters').innerHTML = standingsButtons;
    $('#standingsCategoryFilters').hidden = !eventCategories.length;
  }
  function renderDateFilters(items) {
    const dates = [...new Set(items.map(match => match.match_date).filter(Boolean))].sort();
    if (selectedDate !== 'all' && !dates.includes(selectedDate)) selectedDate = 'all';
    const options = [{ value: 'all', label: 'Semua tanggal' }, ...dates.map(date => ({ value: date, label: formatDate(date) }))];
    $('#scheduleDateFilters').innerHTML = options.map(option =>
      `<button class="filter${option.value === selectedDate ? ' active' : ''}" type="button" data-match-date="${escapeHtml(option.value)}">${escapeHtml(option.label)}</button>`
    ).join('');
    $('#scheduleDateFilters').hidden = !dates.length;
  }
  function renderParticipants() {
    const filtered = participants.filter(team => !selectedCategory || team.event_category === selectedCategory);
    $('#participantList').innerHTML = filtered.length ? filtered.map(team => `
      <button class="participant-card" type="button" data-team-id="${team.id}">
        <span class="participant-logo">${team.logo ? `<img src="/team-logos/${encodeURIComponent(team.logo)}" alt="">` : escapeHtml(team.name.slice(0, 2).toUpperCase())}</span>
        <span><small>${escapeHtml(team.event_category || 'Kategori umum')}</small><b>${escapeHtml(team.name)}</b><em>${team.players.length} pemain · ${team.staff.length} pelatih/ofisial</em></span>
        <strong>LIHAT TIM ↗</strong>
      </button>`).join('') : '<div class="empty-state">Belum ada tim peserta untuk kategori ini.</div>';
  }
  function getPlayerStats(team, player) {
    const playerName = String(player.name || '').trim().toLocaleLowerCase('id-ID');
    const playerNumber = player.number == null ? '' : String(player.number);
    let goals = 0;
    const cards = { yellow: 0, red: 0 };
    matches.filter(match => match.status === 'Selesai' && match.event_category === team.event_category)
      .forEach(match => {
        const side = [match.home_team, match.away_team].findIndex(name =>
          String(name || '').trim().toLocaleLowerCase('id-ID') === String(team.name || '').trim().toLocaleLowerCase('id-ID'));
        if (side === -1) return;
        const sideName = side === 0 ? 'home' : 'away';
        const isPlayer = entry => {
          if (player.id != null && entry.player_id != null) return Number(entry.player_id) === Number(player.id);
          const sameName = String(entry.name || '').trim().toLocaleLowerCase('id-ID') === playerName;
          const sameNumber = playerNumber === '' || entry.number == null || String(entry.number) === playerNumber;
          return sameName && sameNumber;
        };
        const playerGoals = (match.scorers?.[sideName] || []).filter(isPlayer);
        goals += playerGoals.reduce((total, scorer) => total + (scorer.own_goal ? 0 : Math.max(0, Number(scorer.goals) || 0)), 0);
        (match.cards?.[sideName] || []).filter(isPlayer).forEach(card => {
          if (card.type === 'yellow' || card.type === 'red') cards[card.type] += 1;
        });
      });
    return { goals, cards };
  }
  function renderLeaderboard() {
    const rows = selectedCategory ? leaderboard[selectedCategory] || [] :
      Object.values(leaderboard).flat().sort((a, b) => Number(b.goals) - Number(a.goals));
    const podium = rows.slice(0, 3).map((row, index) => ({ row, rank: index + 1 }));
    $('#leaderboardPodium').innerHTML = podium.length ? podium.map(({ row, rank }) => `
      <article class="leaderboard-podium-card podium-place-${rank}">
        <strong class="podium-rank">${rank}</strong>
        <span class="podium-player-photo">${row.photo ? `<img src="/team-logos/${encodeURIComponent(row.photo)}" alt="Foto ${escapeHtml(row.name)}">` : '⚽'}</span>
        <b class="podium-player-name">${escapeHtml(row.name)}</b>
        <small class="podium-team-name">${row.team_logo ? `<img src="/team-logos/${encodeURIComponent(row.team_logo)}" alt="" loading="lazy">` : ''}<span>${escapeHtml(row.team)}</span></small>
        <strong class="podium-goals">${Number(row.goals)} <small>GOL</small></strong>
      </article>`).join('') : '';
    $('#leaderboardList').innerHTML = rows.length > 3 ? rows.slice(3).map((row, index) => `
      <article class="leaderboard-row">
        <strong class="leaderboard-rank">${String(index + 4).padStart(2, '0')}</strong>
        <span class="leaderboard-player-photo">${row.photo ? `<img src="/team-logos/${encodeURIComponent(row.photo)}" alt="Foto ${escapeHtml(row.name)}">` : '⚽'}</span>
        <span class="leaderboard-player"><b>${escapeHtml(row.name)}</b><small class="leaderboard-team">${row.team_logo ? `<img src="/team-logos/${encodeURIComponent(row.team_logo)}" alt="">` : ''}<span>${escapeHtml(row.team)}</span></small><small>${escapeHtml(selectedCategory || row.event_category || '')}</small></span>
        <strong class="leaderboard-goals">${Number(row.goals)}<small>GOL</small></strong>
      </article>`).join('') : rows.length ? '' : '<div class="empty-state">Belum ada pencetak gol tercatat pada pertandingan selesai.</div>';
  }
  function activateView(view) {
    const activeTab = $(`.event-tab[data-view="${view}"]`);
    if (!activeTab) return;
    $$('.event-tab').forEach(tab => {
      const active = tab === activeTab;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    $$('.event-feature-panel').forEach(panel => {
      panel.hidden = panel.id !== view;
    });
  }
  function showTeamRoster(teamId) {
    const team = participants.find(item => item.id === Number(teamId));
    if (!team) return;
    const playerCards = team.players.length ? team.players.map(player => {
      const stats = getPlayerStats(team, player);
      const verified = Boolean(Number(player.verified));
      return `
        <button class="member-card player-member-card" type="button" data-player-id="${player.id}" aria-label="Lihat profil ${escapeHtml(player.name)}">
          <div class="member-photo-wrap">
            ${player.photo ? `<img src="/team-logos/${encodeURIComponent(player.photo)}" alt="Foto ${escapeHtml(player.name)}">` : '<span class="member-no-photo">PEMAIN</span>'}
            <span class="member-number">${player.number == null || player.number === '' ? 'PEMAIN' : `#${escapeHtml(player.number)}`}</span>
          </div>
          <div class="member-card-info">
            <b class="member-name" title="${escapeHtml(capitalizeWords(player.name))}">${escapeHtml(capitalizeWords(player.name))}</b>
            <span class="team-verification-badge${verified ? ' is-verified' : ''}">${verified ? 'TERVERIFIKASI' : 'MENUNGGU VERIFIKASI'}</span>
            <div class="player-stats">
              <span class="player-goal-stat">${stats.goals} Gol</span>
              ${stats.cards.yellow ? `<span class="player-card-indicator yellow" role="img" aria-label="Kartu kuning: ${stats.cards.yellow}" title="Kartu kuning">${stats.cards.yellow}</span>` : ''}
              ${stats.cards.red ? `<span class="player-card-indicator red" role="img" aria-label="Kartu merah: ${stats.cards.red}" title="Kartu merah">${stats.cards.red}</span>` : ''}
            </div>
          </div>
        </button>`;
    }).join('') : '<p class="roster-empty">Data pemain belum tersedia.</p>';
    const staffCards = team.staff.length ? team.staff.map(member => `
      <article class="member-card staff-card">
        <div class="member-photo-wrap">
          ${member.photo ? `<img src="/team-logos/${encodeURIComponent(member.photo)}" alt="Foto ${escapeHtml(member.name)}">` : '<span class="member-no-photo">OFISIAL</span>'}
        </div>
        <div class="member-card-info">
          <b class="member-name" title="${escapeHtml(capitalizeWords(member.name))}">${escapeHtml(capitalizeWords(member.name))}</b>
          <div class="player-stats">
            <span class="member-role">${escapeHtml(capitalizeWords(member.role))}</span>
            ${member.position ? `<span>${escapeHtml(capitalizeWords(member.position))}</span>` : ''}
          </div>
        </div>
      </article>`).join('') : '<p class="roster-empty">Data pelatih/ofisial belum tersedia.</p>';
    $('#teamRosterContent').innerHTML = `
      <p class="eyebrow">${escapeHtml(team.event_category || 'PESERTA EVENT')}</p>
      <div class="team-roster-heading">${team.logo ? `<img src="/team-logos/${encodeURIComponent(team.logo)}" alt="">` : ''}
        <div><h2 id="teamRosterTitle">${escapeHtml(team.name)}</h2><p>Skuad dan ofisial resmi</p></div>
      </div>
      <h3>PEMAIN</h3><div class="member-grid">${playerCards}</div>
      <h3>PELATIH & OFISIAL</h3><div class="member-grid staff-grid">${staffCards}</div>`;
    $('#teamRosterDialog').showModal();
  }
  function showPlayerProfile(playerId) {
    const team = participants.find(item => item.players.some(player => Number(player.id) === Number(playerId)));
    const player = team?.players.find(item => Number(item.id) === Number(playerId));
    if (!team || !player) return;
    const verified = Boolean(Number(player.verified));
    $('#playerProfileContent').innerHTML = `
      <div class="player-profile">
        ${player.photo
          ? `<img class="player-profile-photo" src="/team-logos/${encodeURIComponent(player.photo)}" alt="Foto ${escapeHtml(player.name)}">`
          : '<div class="player-profile-photo player-profile-placeholder" aria-hidden="true">PEMAIN</div>'}
        <p class="eyebrow">${escapeHtml(team.event_category || 'PESERTA EVENT')} · ${escapeHtml(team.name)}</p>
        <h2 id="playerProfileName">${escapeHtml(capitalizeWords(player.name))}</h2>
        <span class="team-verification-badge${verified ? ' is-verified' : ''}">${verified ? 'TERVERIFIKASI' : 'MENUNGGU VERIFIKASI'}</span>
        <dl class="player-profile-details">
          <div><dt>NO. PUNGGUNG</dt><dd>#${escapeHtml(player.number ?? '—')}</dd></div>
          <div><dt>POSISI</dt><dd>${escapeHtml(player.position || 'Belum diisi')}</dd></div>
          <div><dt>TEMPAT, TANGGAL LAHIR</dt><dd>${escapeHtml(player.birth_info || 'Belum diisi')}</dd></div>
        </dl>
      </div>`;
    $('#playerProfileDialog').showModal();
  }
  async function load() {
    if (!/^\d+$/.test(eventId || '')) {
      $('#eventTitle').textContent = 'Event tidak ditemukan';
      $('#eventDescription').textContent = 'ID event tidak valid.';
      $('#matchList').innerHTML = '';
      return;
    }
    try {
      const response = await fetch(`/api/public/events/${encodeURIComponent(eventId)}`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error(response.status === 404 ? 'Event tidak ditemukan.' : 'Gagal memuat detail event.');
      const data = await response.json();
      const event = data.event;
      eventTitle = event.title || '';
      eventCategories = event.categories || [];
      selectedCategory = eventCategories[0] || '';
      matches = data.matches || [];
      participants = data.participants || [];
      leaderboard = data.leaderboard || {};
      standings = data.standings || {};
      if (eventTitle.toLocaleLowerCase('id-ID').replace(/[^a-z0-9]/g, '').includes('iflstudentseries7')) {
        $('#leaderboard .section-note').innerHTML =
          'Pencetak gol dari pertandingan selesai<br>Babak 16 Besar sampai Final.';
      }
      $('#eventType').textContent = event.category || 'TURNAMEN';
      $('#eventTitle').textContent = event.title;
      $('#eventDescription').textContent = event.description || 'Ikuti jadwal dan hasil pertandingan resmi pada event ini.';
      const dates = event.end_date && event.end_date !== event.start_date
        ? `${formatDate(event.start_date)} — ${formatDate(event.end_date)}`
        : formatDate(event.start_date);
      $('#eventDateIcon').innerHTML = icon('calendar');
      $('#eventLocationIcon').innerHTML = icon('pin');
      $('#eventDates').textContent = dates;
      $('#eventLocation').textContent = event.location || 'Pontianak';
      $('#eventStatus').textContent = event.status || 'Akan Datang';
      const registrationOpen = String(event.status || '').toLocaleLowerCase('id-ID') === 'pendaftaran dibuka';
      $('#eventRegisterButton').classList.toggle('is-disabled', !registrationOpen);
      $('#eventRegisterButton').setAttribute('aria-disabled', String(!registrationOpen));
      $('#eventRegisterButton').href = registrationOpen ? '/login-tim' : '#';
      $('#eventRegisterButton').setAttribute('aria-label', registrationOpen ? 'Daftar event melalui akun tim' : 'Pendaftaran event belum dibuka');
      $('#eventRegisterButton').querySelector('span').textContent = registrationOpen ? 'DAFTAR EVENT' : 'PENDAFTARAN BELUM DIBUKA';
      setEventSeo(event);
      renderCategories();
      render();
      if (location.hash === '#schedule') {
        activateView('schedule');
        requestAnimationFrame(() => $('#schedule').scrollIntoView({ behavior: 'smooth', block: 'start' }));
      }
    } catch (error) {
      $('#eventTitle').textContent = 'Event tidak tersedia';
      $('#eventDescription').textContent = error.message;
      $('#matchList').innerHTML = '<div class="empty-state">Silakan kembali ke daftar event.</div>';
    }
  }
  document.addEventListener('click', event => {
    if (event.target.closest('#eventRegisterButton.is-disabled')) {
      event.preventDefault();
      return;
    }
    const standingsButton = event.target.closest('#standingsCategoryFilters [data-category]');
    if (standingsButton) {
      standingsCategory = standingsButton.dataset.category === 'all' ? 'all' : standingsButton.dataset.category;
      renderCategories();
      renderStandings();
      return;
    }
    const matchButton = event.target.closest('[data-match-id]');
    if (matchButton) {
      showMatchDetail(matchButton.dataset.matchId);
      return;
    }
    const button = event.target.closest('[data-category]');
    if (button) {
      selectedCategory = button.dataset.category;
      selectedDate = 'all';
      renderCategories();
      render();
      return;
    }
    const dateButton = event.target.closest('[data-match-date]');
    if (dateButton) {
      selectedDate = dateButton.dataset.matchDate;
      render();
    }
  });
  const viewTabs = $$('.event-tab');
  viewTabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateView(tab.dataset.view));
    tab.addEventListener('keydown', event => {
      let nextIndex;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % viewTabs.length;
      if (event.key === 'ArrowLeft') nextIndex = (index - 1 + viewTabs.length) % viewTabs.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = viewTabs.length - 1;
      if (nextIndex === undefined) return;
      event.preventDefault();
      viewTabs[nextIndex].focus();
      activateView(viewTabs[nextIndex].dataset.view);
    });
  });
  $('#participantList').addEventListener('click', event => {
    const card = event.target.closest('[data-team-id]');
    if (card) showTeamRoster(card.dataset.teamId);
  });
  $('#closeTeamRoster').addEventListener('click', () => $('#teamRosterDialog').close());
  $('#teamRosterDialog').addEventListener('click', event => {
    if (event.target === $('#teamRosterDialog')) $('#teamRosterDialog').close();
  });
  $('#teamRosterContent').addEventListener('click', event => {
    const player = event.target.closest('[data-player-id]');
    if (player) showPlayerProfile(player.dataset.playerId);
  });
  $('#closePlayerProfile').addEventListener('click', () => $('#playerProfileDialog').close());
  $('#playerProfileDialog').addEventListener('click', event => {
    if (event.target === $('#playerProfileDialog')) $('#playerProfileDialog').close();
  });
  $('#closeMatchDetail').addEventListener('click', () => $('#matchDetailDialog').close());
  $('#matchDetailDialog').addEventListener('click', event => {
    if (event.target === $('#matchDetailDialog')) $('#matchDetailDialog').close();
  });
  $('#year').textContent = new Date().getFullYear();
  load();
})();
