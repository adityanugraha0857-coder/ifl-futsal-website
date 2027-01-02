(function (root, factory) {
  const playoff = factory();
  if (typeof module === 'object' && module.exports) module.exports = playoff;
  else root.IFLPlayoff = playoff;
})(globalThis, function () {
  'use strict';

  const rules = {
    sd12: {
      expectedTeams: 16,
      firstRank: 5,
      gameCount: 4,
      bracketSize: 8,
      times: ['07:00', '07:30', '08:00', '08:30']
    },
    sd34: {
      expectedTeams: 23,
      firstRank: 10,
      gameCount: 7,
      bracketSize: 16,
      times: ['13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00']
    },
    sd56: {
      expectedTeams: 23,
      firstRank: 11,
      gameCount: 6,
      bracketSize: 16,
      times: ['16:30', '17:00', '17:30', '18:00', '18:30', '19:00']
    },
    sma: {
      expectedTeams: 16,
      firstRank: 5,
      gameCount: 4,
      bracketSize: 8,
      times: ['19:30', '20:15', '21:00', '21:45']
    }
  };

  function normalizeName(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleLowerCase('id-ID')
      .replace(/[^a-z0-9]+/g, '');
  }

  function rankTeams(category, teams) {
    let ranked = teams.map((team, index) => ({ ...team, rank: index + 1 }));
    if (normalizeName(category) !== 'sd56') {
      return { ranked, warning: '' };
    }

    const expectedOrder = [
      'sd10utara',
      'sditkhulafaurrasyidin',
      'sdn18ponbarleo'
    ];
    const currentOrder = ranked.slice(20, 23).map(team => normalizeName(team.team));
    if (ranked.length !== 23 ||
        currentOrder.some((team, index) => team !== expectedOrder[index])) {
      return {
        ranked,
        warning: 'Penyesuaian playoff SD 5–6 menunggu klasemen 23 tim dengan urutan SD 10 Utara, SDIT Khulafaur Rasyidin, lalu SDN 18 Ponbar Leo.'
      };
    }

    ranked = [
      ...ranked.slice(0, 20),
      ranked[21],
      ranked[22],
      ranked[20]
    ].map((team, index) => ({ ...team, rank: index + 1 }));
    return { ranked, warning: '' };
  }

  function bracketSeedPositions(size) {
    let positions = [1, 2];
    while (positions.length < size) {
      const nextSeed = positions.length * 2 + 1;
      positions = positions.flatMap(seed => [seed, nextSeed - seed]);
    }
    return positions;
  }

  function roundName(teamCount) {
    if (teamCount === 16) return 'Babak 16 Besar';
    if (teamCount === 8) return 'Perempat Final';
    if (teamCount === 4) return 'Semifinal';
    return 'Final';
  }

  function buildKnockoutRounds(category, rule, ranked, fixtures) {
    const directCount = rule.bracketSize - fixtures.length;
    const seededTeams = new Map();
    ranked.slice(0, directCount).forEach(team => seededTeams.set(team.rank, team.team));
    fixtures.forEach((fixture, index) => {
      seededTeams.set(directCount + index + 1, `Pemenang Playoff ${index + 1}`);
    });

    const fixedBracketSlots = ['sd12', 'sma'].includes(normalizeName(category))
      ? [1, 5, 4, 8, 2, 6, 3, 7]
      : bracketSeedPositions(rule.bracketSize);
    let slots = fixedBracketSlots.map(seed => seededTeams.get(seed));
    const rounds = [];
    while (slots.length >= 2) {
      const name = roundName(slots.length);
      const fixturesInRound = [];
      for (let index = 0; index < slots.length; index += 2) {
        fixturesInRound.push({ home: slots[index], away: slots[index + 1] });
      }
      rounds.push({ name, fixtures: fixturesInRound });
      slots = fixturesInRound.map((_, index) => `Pemenang ${name} ${index + 1}`);
    }
    return rounds;
  }

  function resolvePlayoffResults(plan, matches) {
    if (!plan || !Array.isArray(plan.fixtures) || !Array.isArray(plan.knockoutRounds)) {
      return plan;
    }

    const playoffMatches = Array.isArray(matches) ? matches : [];
    const winners = new Map();
    plan.fixtures.forEach(fixture => {
      const home = normalizeName(fixture.homeTeam);
      const away = normalizeName(fixture.awayTeam);
      const match = playoffMatches.find(item => {
        const matchHome = normalizeName(item.home_team);
        const matchAway = normalizeName(item.away_team);
        return (matchHome === home && matchAway === away) ||
          (matchHome === away && matchAway === home);
      });
      if (!match || match.status !== 'Selesai' ||
          match.home_score == null || match.away_score == null) return;

      const homeScore = Number(match.home_score);
      const awayScore = Number(match.away_score);
      if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) return;

      let winner;
      if (homeScore !== awayScore) {
        winner = homeScore > awayScore ? match.home_team : match.away_team;
      } else {
        if (match.home_penalty_score == null || match.away_penalty_score == null) return;
        const homePenaltyScore = Number(match.home_penalty_score);
        const awayPenaltyScore = Number(match.away_penalty_score);
        if (!Number.isFinite(homePenaltyScore) || !Number.isFinite(awayPenaltyScore) ||
            homePenaltyScore === awayPenaltyScore) return;
        winner = homePenaltyScore > awayPenaltyScore ? match.home_team : match.away_team;
      }

      winners.set(fixture.number, winner);
    });

    const resolveTeam = team => {
      const placeholder = /^Pemenang\s+Playoff\s+(\d+)$/i.exec(String(team || '').trim());
      return placeholder ? winners.get(Number(placeholder[1])) || team : team;
    };

    return {
      ...plan,
      knockoutRounds: plan.knockoutRounds.map(round => ({
        ...round,
        fixtures: round.fixtures.map(fixture => ({
          ...fixture,
          home: resolveTeam(fixture.home),
          away: resolveTeam(fixture.away)
        }))
      }))
    };
  }

  function buildPlayoffPlan(category, teams) {
    const rule = rules[normalizeName(category)];
    if (!rule) return null;

    const sourceTeams = Array.isArray(teams) ? teams : [];
    const { ranked, warning } = rankTeams(category, sourceTeams);
    if (warning) {
      return { date: '2027-01-01', fixtures: [], rankedTeams: ranked, knockoutRounds: [], warning };
    }

    const rankEnd = rule.firstRank + rule.gameCount * 2 - 1;
    const rankOnlySma = normalizeName(category) === 'sma' && ranked.length === 0;
    if (ranked.length !== rule.expectedTeams && !rankOnlySma) {
      return {
        date: '2027-01-01',
        fixtures: [],
        rankedTeams: ranked,
        knockoutRounds: [],
        warning: `Playoff ${category} menunggu klasemen lengkap ${rule.expectedTeams} tim.`
      };
    }

    const seededTeams = rankOnlySma
      ? Array.from({ length: rule.expectedTeams }, (_, index) => ({
        rank: index + 1,
        team: `Peringkat ${index + 1}`
      }))
      : ranked;
    const fixtures = Array.from({ length: rule.gameCount }, (_, index) => {
      const homeRank = rule.firstRank + index;
      const awayRank = rankEnd - index;
      return {
        number: index + 1,
        time: rule.times[index],
        homeRank,
        awayRank,
        homeTeam: seededTeams[homeRank - 1]?.team || `Peringkat ${homeRank}`,
        awayTeam: seededTeams[awayRank - 1]?.team || `Peringkat ${awayRank}`
      };
    });
    const adjustment = normalizeName(category) === 'sd56'
      ? 'Seed playoff disesuaikan: SD 10 Utara ke peringkat 23; SDIT Khulafaur Rasyidin ke 21 dan SDN 18 Ponbar Leo ke 22. Klasemen hasil liga tetap mengikuti data resmi.'
      : '';

    return {
      date: '2027-01-01',
      fixtures,
      rankedTeams: seededTeams,
      knockoutRounds: buildKnockoutRounds(category, rule, seededTeams, fixtures),
      thirdPlaceFixture: {
        home: 'Kalah Semifinal 1',
        away: 'Kalah Semifinal 2'
      },
      warning: rankOnlySma
        ? 'Klasemen SMA belum dipublikasikan di website; nama tim akan tampil setelah klasemen tersedia.'
        : '',
      adjustment
    };
  }

  return { buildPlayoffPlan, normalizeName, resolvePlayoffResults };
});
