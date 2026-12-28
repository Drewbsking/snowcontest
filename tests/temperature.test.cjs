const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const code = fs.readFileSync(path.join(__dirname, '..', 'temperature.js'), 'utf8');
const { season, week } = vm.runInNewContext(code + '\nSnowTemperature');

function readings(first, values) {
  return values.map((avg_temp_f, i) => ({
    date: new Date(Date.parse(first) + i * 86400000).toISOString().slice(0, 10),
    avg_temp_f, snow: null
  }));
}

test('freezing streaks include 32°F, stop at gaps and ignore unreported days after the latest reading', () => {
  const today = new Date(2026, 11, 28);
  const daily = readings('2026-12-20', [-1, 0, 32, null, 30, 31, 32.5, 22, null, -5]);
  daily[0].snow = 0;
  daily[1].snow = 0.1;
  const stats = season(daily, 2026, 0.1, today);
  assert.equal(stats.latest, '2026-12-27');
  assert.equal(stats.streak, 1);
  assert.deepEqual({ ...stats.longest }, { length: 3, start: '2026-12-20', end: '2026-12-22' });
  assert.equal(stats.coldestSnowDay.date, '2026-12-21');
  assert.equal(season(daily.slice(0, 7), 2026, 0.1, today).streak, 0);
  assert.equal(season([], 2026, 0.1, today).streak, null);
  assert.equal(season([daily[0], daily[2]], 2026, 0.1, today).streak, 1);
});

test('seven-day averages compare complete matching dates across New Year, including valid zeros', () => {
  const daily = readings('2026-12-29', [0, 10, 20, 30, 40, 50, 60, null]);
  const histories = [
    { year: 2025, daily: readings('2025-12-29', Array(7).fill(20)) },
    { year: 2024, daily: readings('2024-12-29', Array(7).fill(0)) },
    { year: 2023, daily: readings('2023-12-29', [90, 90, 90, null, 90, 90, 90]) }
  ];
  const result = week(daily, '2027-01-04', histories);
  assert.deepEqual({ ...result }, {
    start: '2026-12-29', end: '2027-01-04', average: 30, historical: 10, count: 2
  });
  daily[2].avg_temp_f = null;
  assert.equal(week(daily, '2027-01-04', histories).average, null);
  assert.equal(week(daily, '2027-01-04', []).historical, null);
});

test('a week containing February 29 only uses matching leap years', () => {
  const result = week(readings('2024-02-25', Array(7).fill(20)), '2024-03-02', [
    { year: 2019, daily: readings('2020-02-25', Array(7).fill(30)) },
    { year: 2022, daily: readings('2023-02-25', Array(7).fill(40)) }
  ]);
  assert.equal(result.count, 1);
  assert.equal(result.historical, 30);
});

test('a week straddling July 1 draws June readings from the preceding season', () => {
  const result = week(readings('2026-07-01', [10, 10, 10]), '2026-07-03', [
    { year: 2025, daily: [...readings('2025-07-01', [20, 20, 20]), ...readings('2026-06-27', [3, 3, 3, 3])] },
    { year: 2024, daily: readings('2025-06-27', [6, 6, 6, 6]) }
  ]);
  assert.equal(result.average, 6);
  assert.equal(result.count, 1);
  assert.equal(result.historical, 12);
});
