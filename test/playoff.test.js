'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPlayoffPlan, resolvePlayoffResults } = require('../public/playoff');

function makeTeams(names) {
  return names.map(team => ({ team }));
}

test('builds SD 5-6 playoff fixtures with the requested three-team reseeding', () => {
  const names = [
    'Min 2 Merah',
    'Min 1 Kkr',
    'Sdn 03 Ponsel',
    'Sdit Al Karima Kuburaya',
    'SDIT HARUNIYAH',
    'Sdataz Brave 5-6',
    'Sd Muhammadiyah 2',
    'SD AL IKHWAH',
    'SDN 05 TIMUR',
    'Sdn 17 Kota Galacticos',
    'Sdn 71 Ponbar',
    'Sdn 14 Ponkot',
    'Sdn 68 Ponbar',
    'Sd Muhammadiyah 2 B',
    'Sdn 18 Ponbar Scorpio',
    'Mis Nurul Hasanah',
    'Min 3 Victory',
    'SDN 22 PONBAR',
    'Min 3 Pontianak Winner',
    'Min 2 B (kuning)',
    'sd 10 utara',
    'Sdit Khulafaur Rasyidin',
    'Sdn 18 Ponbar Leo'
  ];
  const plan = buildPlayoffPlan('SD 5-6', makeTeams(names));

  assert.deepEqual(plan.rankedTeams.slice(20).map(team => [team.rank, team.team]), [
    [21, 'Sdit Khulafaur Rasyidin'],
    [22, 'Sdn 18 Ponbar Leo'],
    [23, 'sd 10 utara']
  ]);
  assert.deepEqual(plan.fixtures.map(match => [
    match.homeRank, match.homeTeam, match.awayRank, match.awayTeam, match.time
  ]), [
    [11, 'Sdn 71 Ponbar', 22, 'Sdn 18 Ponbar Leo', '16:30'],
    [12, 'Sdn 14 Ponkot', 21, 'Sdit Khulafaur Rasyidin', '17:00'],
    [13, 'Sdn 68 Ponbar', 20, 'Min 2 B (kuning)', '17:30'],
    [14, 'Sd Muhammadiyah 2 B', 19, 'Min 3 Pontianak Winner', '18:00'],
    [15, 'Sdn 18 Ponbar Scorpio', 18, 'SDN 22 PONBAR', '18:30'],
    [16, 'Mis Nurul Hasanah', 17, 'Min 3 Victory', '19:00']
  ]);
  assert.equal(names[20], 'sd 10 utara');
  assert.match(plan.adjustment, /klasemen hasil liga tetap/i);
  assert.equal(plan.knockoutRounds[0].name, 'Babak 16 Besar');
});

test('builds SD 1-2 qualifiers and preserves standings order for SD 3-4 and SMA', () => {
  const sd12 = buildPlayoffPlan('SD 1-2', makeTeams(Array.from({ length: 16 }, (_, index) => `SD12 ${index + 1}`)));
  const sd34Teams = makeTeams(Array.from({ length: 23 }, (_, index) => `SD34 ${index + 1}`));
  const smaTeams = makeTeams(Array.from({ length: 16 }, (_, index) => `SMA ${index + 1}`));
  const sd34 = buildPlayoffPlan('SD 3-4', sd34Teams);
  const sma = buildPlayoffPlan('SMA', smaTeams);

  assert.deepEqual(sd12.fixtures.map(match => [
    match.homeRank, match.homeTeam, match.awayRank, match.awayTeam, match.time
  ]), [
    [5, 'SD12 5', 12, 'SD12 12', '07:00'],
    [6, 'SD12 6', 11, 'SD12 11', '07:30'],
    [7, 'SD12 7', 10, 'SD12 10', '08:00'],
    [8, 'SD12 8', 9, 'SD12 9', '08:30']
  ]);
  assert.deepEqual(sd12.knockoutRounds.map(round => round.name), [
    'Perempat Final', 'Semifinal', 'Final'
  ]);
  assert.deepEqual(sd12.knockoutRounds[0].fixtures, [
    { home: 'SD12 1', away: 'Pemenang Playoff 1' },
    { home: 'SD12 4', away: 'Pemenang Playoff 4' },
    { home: 'SD12 2', away: 'Pemenang Playoff 2' },
    { home: 'SD12 3', away: 'Pemenang Playoff 3' }
  ]);
  assert.deepEqual(sd12.knockoutRounds[1].fixtures, [
    { home: 'Pemenang Perempat Final 1', away: 'Pemenang Perempat Final 2' },
    { home: 'Pemenang Perempat Final 3', away: 'Pemenang Perempat Final 4' }
  ]);
  assert.deepEqual(sd34.fixtures.map(match => [match.homeRank, match.awayRank]), [
    [10, 23], [11, 22], [12, 21], [13, 20], [14, 19], [15, 18], [16, 17]
  ]);
  assert.deepEqual(sma.fixtures.map(match => [match.homeRank, match.awayRank]), [
    [5, 12], [6, 11], [7, 10], [8, 9]
  ]);
  assert.equal(sd34.fixtures[0].homeTeam, 'SD34 10');
  assert.equal(sma.fixtures[0].awayTeam, 'SMA 12');
  assert.equal(sma.fixtures[0].homeTeam, 'SMA 5');
  assert.equal(sma.knockoutRounds[0].name, 'Perempat Final');
  assert.deepEqual(sma.knockoutRounds[0].fixtures, [
    { home: 'SMA 1', away: 'Pemenang Playoff 1' },
    { home: 'SMA 4', away: 'Pemenang Playoff 4' },
    { home: 'SMA 2', away: 'Pemenang Playoff 2' },
    { home: 'SMA 3', away: 'Pemenang Playoff 3' }
  ]);
  assert.deepEqual(sma.knockoutRounds[1].fixtures, [
    { home: 'Pemenang Perempat Final 1', away: 'Pemenang Perempat Final 2' },
    { home: 'Pemenang Perempat Final 3', away: 'Pemenang Perempat Final 4' }
  ]);
});

test('advances completed SD 1-2 playoff winners into the correct quarterfinal slots', () => {
  const plan = buildPlayoffPlan('SD 1-2', makeTeams(
    Array.from({ length: 16 }, (_, index) => `SD12 ${index + 1}`)
  ));
  const resolved = resolvePlayoffResults(plan, [
    { home_team: 'SD12 5', away_team: 'SD12 12', home_score: 2, away_score: 1, status: 'Selesai' },
    { home_team: 'SD12 11', away_team: 'SD12 6', home_score: 0, away_score: 3, status: 'Selesai' },
    {
      home_team: 'SD12 7',
      away_team: 'SD12 10',
      home_score: 1,
      away_score: 1,
      home_penalty_score: 4,
      away_penalty_score: 3,
      status: 'Selesai'
    },
    { home_team: 'SD12 9', away_team: 'SD12 8', home_score: 1, away_score: 1, status: 'Selesai' }
  ]);

  assert.deepEqual(resolved.knockoutRounds[0].fixtures, [
    { home: 'SD12 1', away: 'SD12 5' },
    { home: 'SD12 4', away: 'Pemenang Playoff 4' },
    { home: 'SD12 2', away: 'SD12 6' },
    { home: 'SD12 3', away: 'SD12 7' }
  ]);
  assert.equal(plan.knockoutRounds[0].fixtures[0].away, 'Pemenang Playoff 1');
});

test('advances SMA playoff winners into the SD 1-2 bracket path', () => {
  const teams = [
    'Sman 11 A',
    'SMAN 1 RASAU JAYA',
    'Sma 3 Ptk',
    'SMA Taman Mulia',
    'Sman 4 Pontianak',
    'MA AL HABIB',
    'MAN 2',
    'Sma 1 Siantan',
    'Sma Muhammadiyah 1 Ptk',
    'Pesantren Syibul Qulub',
    'Sma Pelangi Nusantara',
    'Sman 11 B',
    'Smk 1 Sera',
    'Sma Labbaik',
    "Sma Mahyajatul Qurra'",
    'SMA DARUNAIM'
  ];
  const plan = buildPlayoffPlan('SMA', makeTeams(teams));
  const resolved = resolvePlayoffResults(plan, [
    { home_team: teams[4], away_team: teams[11], home_score: 5, away_score: 1, status: 'Selesai' },
    { home_team: teams[5], away_team: teams[10], home_score: 0, away_score: 3, status: 'Selesai' },
    { home_team: teams[6], away_team: teams[9], home_score: 4, away_score: 0, status: 'Selesai' },
    { home_team: teams[7], away_team: teams[8], home_score: 0, away_score: 3, status: 'Selesai' }
  ]);

  assert.deepEqual(resolved.knockoutRounds[0].fixtures, [
    { home: teams[0], away: teams[4] },
    { home: teams[3], away: teams[8] },
    { home: teams[1], away: teams[10] },
    { home: teams[2], away: teams[6] }
  ]);
});

test('builds SMA playoff fixtures from the current 16-team standings', () => {
  const teams = makeTeams([
    'Sman 11 A',
    'SMAN 1 RASAU JAYA',
    'Sma 3 Ptk',
    'SMA Taman Mulia',
    'Sman 4 Pontianak',
    'MA AL HABIB',
    'MAN 2',
    'Sma 1 Siantan',
    'Sma Muhammadiyah 1 Ptk',
    'Pesantren Syibul Qulub',
    'Sma Pelangi Nusantara',
    'Sman 11 B',
    'Smk 1 Sera',
    'Sma Labbaik',
    "Sma Mahyajatul Qurra'",
    'SMA DARUNAIM'
  ]);
  const plan = buildPlayoffPlan('SMA', teams);

  assert.deepEqual(plan.fixtures.map(fixture => [
    fixture.homeRank, fixture.homeTeam, fixture.awayRank, fixture.awayTeam
  ]), [
    [5, 'Sman 4 Pontianak', 12, 'Sman 11 B'],
    [6, 'MA AL HABIB', 11, 'Sma Pelangi Nusantara'],
    [7, 'MAN 2', 10, 'Pesantren Syibul Qulub'],
    [8, 'Sma 1 Siantan', 9, 'Sma Muhammadiyah 1 Ptk']
  ]);
});

test('does not seed SD 5-6 playoff when the confirmed bottom-three order changes', () => {
  const names = Array.from({ length: 20 }, (_, index) => `Team ${index + 1}`)
    .concat(['Sdit Khulafaur Rasyidin', 'sd 10 utara', 'Sdn 18 Ponbar Leo']);
  const plan = buildPlayoffPlan('SD 5-6', makeTeams(names));

  assert.equal(plan.fixtures.length, 0);
  assert.match(plan.warning, /menunggu klasemen/i);
});

test('shows SMA rank pairings without inventing team names before publication', () => {
  const plan = buildPlayoffPlan('SMA', []);

  assert.deepEqual(plan.fixtures.map(match => [match.homeTeam, match.awayTeam]), [
    ['Peringkat 5', 'Peringkat 12'],
    ['Peringkat 6', 'Peringkat 11'],
    ['Peringkat 7', 'Peringkat 10'],
    ['Peringkat 8', 'Peringkat 9']
  ]);
  assert.match(plan.warning, /belum dipublikasikan/i);
});

test('includes a third-place match in each supported knockout plan', () => {
  const sd56Teams = Array.from({ length: 20 }, (_, index) => `SD56 ${index + 1}`)
    .concat(['SD 10 Utara', 'SDIT Khulafaur Rasyidin', 'SDN 18 Ponbar Leo']);
  const plans = [
    buildPlayoffPlan('SD 1-2', makeTeams(Array.from({ length: 16 }, (_, index) => `SD12 ${index + 1}`))),
    buildPlayoffPlan('SD 3-4', makeTeams(Array.from({ length: 23 }, (_, index) => `SD34 ${index + 1}`))),
    buildPlayoffPlan('SD 5-6', makeTeams(sd56Teams)),
    buildPlayoffPlan('SMA', makeTeams(Array.from({ length: 16 }, (_, index) => `SMA ${index + 1}`)))
  ];

  plans.forEach(plan => {
    assert.deepEqual(plan.thirdPlaceFixture, {
      home: 'Kalah Semifinal 1',
      away: 'Kalah Semifinal 2'
    });
  });
});
