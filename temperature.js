// ACIS returns chronological daily rows for one July–June season. Treat ISO
// dates as calendar days in UTC so daylight saving changes don't split a run.
const SnowTemperature = (() => {
  const dayMs = 86400000;
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

  function season(daily, startYear, snowThreshold, today = new Date()) {
    const cutoff = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const winterStart = Date.UTC(startYear, 11, 1);
    const winterEnd = Date.UTC(startYear + 1, 2, 1);
    const winter = [];
    let latest = null;
    let previousDay = null;
    let streak = 0;
    let streakStart = null;
    let longest = null;
    let coldestSnowDay = null;

    for (const row of daily) {
      if (!Number.isFinite(row?.avg_temp_f)) continue;
      const day = Date.parse(row.date);
      if (!Number.isFinite(day) || day > cutoff) continue;
      const temp = row.avg_temp_f;
      if (day >= winterStart && day < winterEnd) winter.push(temp);
      if (row.snow >= snowThreshold && (!coldestSnowDay || temp < coldestSnowDay.avg_temp_f)) {
        coldestSnowDay = row;
      }
      if (temp > 32 || day - previousDay !== dayMs) streak = 0;
      if (temp <= 32) {
        if (!streak) streakStart = row.date;
        streak++;
        if (!longest || streak > longest.length) {
          longest = { length: streak, start: streakStart, end: row.date };
        }
      }
      latest = row.date;
      previousDay = day;
    }

    return {
      latest, streak: latest ? streak : null, longest, coldestSnowDay,
      winterAverage: winter.length === (winterEnd - winterStart) / dayMs ? mean(winter) : null
    };
  }

  function week(daily, latest, histories) {
    const end = Date.parse(latest);
    const dates = Array.from({ length: 7 }, (_, i) =>
      new Date(end - (6 - i) * dayMs).toISOString().slice(0, 10));
    // A week can cross the July 1 season boundary. Index full dates from
    // adjacent seasons together, then shift each date by whole calendar years.
    const byDate = new Map();
    for (const rows of [daily, ...histories.map(history => history.daily)]) {
      for (const row of rows) {
        if (Number.isFinite(row?.avg_temp_f)) byDate.set(row.date, row.avg_temp_f);
      }
    }
    const startYear = Number(latest.slice(0, 4)) - (latest.slice(5) < '07-01' ? 1 : 0);
    const averageFor = year => {
      const values = dates.map(date => {
        const shiftedYear = Number(date.slice(0, 4)) + year - startYear;
        return byDate.get(`${shiftedYear}${date.slice(4)}`);
      });
      // A non-leap year has no matching Feb 29. Skip the whole comparison
      // week in that case, just as we would for any unreported day.
      return values.every(Number.isFinite) ? mean(values) : null;
    };
    const prior = histories.map(({ year }) => averageFor(year)).filter(Number.isFinite);
    return {
      start: dates[0], end: latest, average: averageFor(startYear),
      historical: prior.length ? mean(prior) : null,
      count: prior.length
    };
  }

  return { season, week };
})();
