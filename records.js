const FIRST_SEASON_YEAR = 2012;
const MEASURABLE_THRESHOLD = 0.1;
const HEAVY_DAY_THRESHOLD = 2.0;
const THREE_INCH_DAY_THRESHOLD = 3.0;
const MAJOR_DAY_THRESHOLD = 6.0;

const summaryEl = document.getElementById('record-summary');
const loadingEl = document.getElementById('records-loading');
const tableBodyEl = document.querySelector('#season-record-table tbody');
const footerUpdatedEl = document.getElementById('data-updated');
const totalsChartEl = document.getElementById('season-total-chart');
const totalsDateEl = document.getElementById('season-total-date');
const toDateChartEl = document.getElementById('to-date-chart');
const toDateLabelEl = document.getElementById('to-date-label');

let toDateChart = null;

function seasonLabel(year) {
  return `${year}-${year + 1}`;
}

function formatDateLabel(dateInput) {
  if (!dateInput) return '';
  const date = typeof dateInput === 'string'
    ? new Date(`${dateInput}T00:00:00`)
    : dateInput instanceof Date
      ? dateInput
      : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function formatInches(value) {
  if (value == null || Number.isNaN(value)) return '--';
  const rounded = Math.round(value * 10) / 10;
  const str = rounded.toFixed(1);
  return str.endsWith('.0') ? str.slice(0, -2) : str;
}

function parseISODate(dateStr) {
  if (!dateStr) return null;
  const date = new Date(`${dateStr}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getCurrentSeasonStartYear(today) {
  const month = today.getMonth() + 1;
  const year = today.getFullYear();
  return month >= 7 ? year : year - 1;
}

// Use a common July–June calendar with Feb 29 so March dates line up in every winter.
const monthDayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const calendar = Array.from({ length: 366 }, (_, index) => {
  const date = new Date(Date.UTC(1999, 6, 1 + index));
  return {
    key: date.toISOString().slice(5, 10),
    label: monthDayFormat.format(date)
  };
});
const dayIndex = new Map(calendar.map((day, index) => [day.key, index]));

function calendarIndex(date) {
  const key = new Date(Date.UTC(2000, date.getMonth(), date.getDate())).toISOString().slice(5, 10);
  return dayIndex.get(key);
}

function chartRange(mode, todayIndex) {
  const last = calendar.length - 1;
  if (mode === 'today') {
    return { min: Math.max(0, todayIndex - 15), max: Math.min(last, todayIndex + 15) };
  }
  return { min: 0, max: mode === 'to-date' ? todayIndex : last };
}

function seasonSeries(record, todayIndex, isCurrent) {
  const data = new Array(calendar.length).fill(null);
  record.daily.forEach((row, index) => {
    if (!row?.date || !Number.isFinite(row.snow) || !Number.isFinite(record.cumulative[index])) return;
    const day = dayIndex.get(row.date.slice(5, 10));
    if (day === undefined || (isCurrent && day > todayIndex)) return;
    data[day] = record.cumulative[index];
  });
  return data;
}

function getNthWeekdayOfMonth(year, month1to12, weekday0to6, nth) {
  const firstOfMonth = new Date(year, month1to12 - 1, 1);
  const firstWeekday = firstOfMonth.getDay();
  const offset = (7 + weekday0to6 - firstWeekday) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  const candidate = new Date(year, month1to12 - 1, day);
  if (candidate.getMonth() !== month1to12 - 1) return null;
  return candidate;
}

function getHolidayListForSeason(startYear) {
  const nextYear = startYear + 1;
  return [
    ...(startYear >= 2026
      ? [{ key: 'veterans', label: 'Veterans Day', date: new Date(startYear, 10, 11) }]
      : []),
    { key: 'thanksgiving', label: 'Thanksgiving', date: getNthWeekdayOfMonth(startYear, 11, 4, 4) },
    { key: 'christmas', label: 'Christmas', date: new Date(startYear, 11, 25) },
    { key: 'newyear', label: "New Year’s Day", date: new Date(nextYear, 0, 1) },
    { key: 'mlk', label: 'MLK Day', date: getNthWeekdayOfMonth(nextYear, 1, 1, 3) },
    { key: 'presidents', label: "Presidents Day", date: getNthWeekdayOfMonth(nextYear, 2, 1, 3) }
  ].map((holiday) => ({
    ...holiday,
    iso: holiday.date ? holiday.date.toISOString().slice(0, 10) : null
  }));
}

function determineLastDataDate(dailyRows) {
  if (!Array.isArray(dailyRows)) return null;
  for (let i = dailyRows.length - 1; i >= 0; i -= 1) {
    const row = dailyRows[i];
    if (!row) continue;
    const dateStr = row.date;
    const snowVal = row.snow;
    if (dateStr && Number.isFinite(snowVal)) {
      const parsed = parseISODate(dateStr);
      if (parsed) return parsed;
    }
  }
  return null;
}

function computeSeasonStats(json, startYear) {
  const daily = Array.isArray(json?.daily) ? json.daily : [];
  const label = seasonLabel(startYear);
  const cumulative = daily.map((row) => (
    typeof row?.seasonal_cum === 'number' && !Number.isNaN(row.seasonal_cum)
      ? row.seasonal_cum
      : null
  ));

  const firstIndex = daily.findIndex((row) => typeof row?.snow === 'number' && !Number.isNaN(row.snow) && row.snow >= MEASURABLE_THRESHOLD);
  let lastIndex = -1;
  for (let i = daily.length - 1; i >= 0; i -= 1) {
    const row = daily[i];
    if (typeof row?.snow === 'number' && !Number.isNaN(row.snow) && row.snow >= MEASURABLE_THRESHOLD) {
      lastIndex = i;
      break;
    }
  }

  const firstSnow = firstIndex >= 0 ? parseISODate(daily[firstIndex].date) : null;
  const lastSnow = lastIndex >= 0 ? parseISODate(daily[lastIndex].date) : null;

  let snowDayCount = 0;
  let heavyDayCount = 0;
  let threeInchDayCount = 0;
  let majorDayCount = 0;
  let streakLength = 0;
  let streakStart = null;
  let streakEnd = null;
  let streakTotal = 0;
  let longestStreak = { length: 0, start: null, end: null };
  let longestStreakTotal = 0;
  let longestStreakCount = 0;
  let largestDaily = { value: null, date: null };
  let totalSnow = 0;
  const months = new Map();
  let januaryMissingDays = 0;
  const januaryYear = startYear + 1;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const finalizeStreak = () => {
    if (streakLength <= 0) return;
    if (streakLength > longestStreak.length) {
      longestStreak = {
        length: streakLength,
        start: streakStart,
        end: streakEnd
      };
      longestStreakTotal = streakTotal;
      longestStreakCount = 1;
    } else if (streakLength === longestStreak.length) {
      longestStreakCount += 1;
      if (streakTotal > longestStreakTotal) {
        longestStreak = {
          length: streakLength,
          start: streakStart,
          end: streakEnd
        };
        longestStreakTotal = streakTotal;
      }
    }
    streakLength = 0;
    streakStart = null;
    streakEnd = null;
    streakTotal = 0;
  };

  daily.forEach((row) => {
    const day = parseISODate(row?.date);
    const snow = Number.isFinite(row?.snow) ? row.snow : null;
    const measurable = snow != null && snow >= MEASURABLE_THRESHOLD;
    if (snow != null) {
      totalSnow += snow;
    }
    if (day && day <= today && snow != null) {
      const index = day.getMonth();
      if (!months.has(index)) {
        months.set(index, { date: day, reports: 0, snowDays: 0, tenths: 0 });
      }
      const month = months.get(index);
      month.reports += 1;
      if (measurable) month.snowDays += 1;
      // Sum in tenths so equal snowfall totals tie even after many additions.
      month.tenths += Math.round(snow * 10);
    } else if (day && day.getMonth() === 0 && day < today) {
      januaryMissingDays += 1;
    }
    if (snow != null && (largestDaily.value == null || snow > largestDaily.value)) {
      largestDaily = { value: snow, date: day };
    }
    if (measurable) {
      snowDayCount += 1;
      if (snow >= HEAVY_DAY_THRESHOLD) heavyDayCount += 1;
      if (snow >= THREE_INCH_DAY_THRESHOLD) threeInchDayCount += 1;
      if (snow >= MAJOR_DAY_THRESHOLD) majorDayCount += 1;

      if (streakLength === 0) {
        streakStart = day;
      }
      streakLength += 1;
      streakTotal += snow;
      streakEnd = day;
    } else if (streakLength > 0) {
      finalizeStreak();
    }
  });
  finalizeStreak();

  let longest = { length: 0, start: null, end: null };
  if (firstIndex >= 0 && lastIndex >= firstIndex) {
    let streakStart = null;
    let streakEnd = null;
    let streakLength = 0;

    const finalize = () => {
      if (streakLength > longest.length) {
        longest = {
          length: streakLength,
          start: streakStart,
          end: streakEnd
        };
      }
      streakStart = null;
      streakEnd = null;
      streakLength = 0;
    };

    for (let i = firstIndex; i <= lastIndex; i += 1) {
      const row = daily[i];
      const snow = row?.snow;
      const day = parseISODate(row?.date);
      const hasNumber = typeof snow === 'number' && !Number.isNaN(snow);
      if (!hasNumber) {
        finalize();
        continue;
      }
      if (snow < MEASURABLE_THRESHOLD) {
        if (!streakStart) streakStart = day;
        streakEnd = day;
        streakLength += 1;
      } else {
        finalize();
      }
    }
    finalize();
  }

  const holidays = getHolidayListForSeason(startYear).map((holiday) => {
    let amount = null;
    let measurable = false;
    if (holiday.iso) {
      const row = daily.find((entry) => entry?.date === holiday.iso);
      if (row && typeof row.snow === 'number' && !Number.isNaN(row.snow)) {
        amount = row.snow;
        measurable = row.snow >= MEASURABLE_THRESHOLD;
      }
    }
    return {
      ...holiday,
      amount,
      measurable
    };
  });

  const holidayHits = holidays.reduce((acc, holiday) => acc + (holiday.measurable ? 1 : 0), 0);

  return {
    startYear,
    label,
    firstSnow,
    firstSnowDayIndex: firstIndex >= 0 ? firstIndex : null,
    lastSnow,
    lastSnowDayIndex: lastIndex >= 0 ? lastIndex : null,
    snowDayCount,
    heavyDayCount,
    threeInchDayCount,
    majorDayCount,
    longestLull: longest,
    longestStreak,
    longestStreakTotal,
    longestStreakCount,
    largestDaily,
    totalSnow,
    cumulative,
    daily,
    temperature: SnowTemperature.season(daily, startYear, MEASURABLE_THRESHOLD, today),
    months: [...months.values()],
    januaryTotal: months.has(0) ? months.get(0).tenths / 10 : null,
    januaryYear,
    januaryMissingDays,
    holidays,
    holidayHits,
    holidayTotal: holidays.length,
    allHolidaysSnowed: holidays.length > 0 && holidayHits === holidays.length,
    dataLastUpdated: determineLastDataDate(daily)
  };
}

function monthlyAverages(records) {
  const currentYear = getCurrentSeasonStartYear(new Date());
  const totals = new Map();
  for (const record of records) {
    if (record.startYear >= currentYear) continue;
    for (const month of record.months) {
      const index = month.date.getMonth();
      const daysInMonth = new Date(month.date.getFullYear(), index + 1, 0).getDate();
      if (month.reports !== daysInMonth) continue;
      if (!totals.has(index)) {
        totals.set(index, { date: month.date, count: 0, snowDays: 0, tenths: 0 });
      }
      const total = totals.get(index);
      total.count += 1;
      total.snowDays += month.snowDays;
      total.tenths += month.tenths;
    }
  }
  return [...totals.values()].map(total => ({
    date: total.date,
    snowDays: total.snowDays / total.count,
    tenths: total.tenths / total.count
  }));
}

function leadingMonths(months, metric, dateFormat) {
  const max = Math.max(0, ...months.map(month => month[metric]));
  if (!max) return null;
  const leaders = months.filter(month => month[metric] === max);
  const names = leaders.map(month => month.date.toLocaleDateString('en-US', dateFormat));
  const amount = metric === 'snowDays'
    ? `${Number(max.toFixed(1))} ${max === 1 ? 'day' : 'days'}`
    : `${formatInches(max / 10)}″`;
  return { names: names.join(', '), amount: amount + (leaders.length > 1 ? ' each' : '') };
}

function temperatureRecords(records) {
  const cards = [];
  const winters = records.filter(rec => Number.isFinite(rec.temperature?.winterAverage));
  winters.sort((a, b) => a.temperature.winterAverage - b.temperature.winterAverage);
  if (winters.length) {
    for (const [title, rec] of [['Coldest Winter', winters[0]], ['Warmest Winter', winters.at(-1)]]) {
      cards.push({
        title, value: `${rec.temperature.winterAverage.toFixed(1)}°F`,
        detail: `${rec.label} · Dec–Feb average`
      });
    }
  }
  const snowDays = records.map(rec => rec.temperature?.coldestSnowDay).filter(Boolean);
  const coldest = snowDays.sort((a, b) => a.avg_temp_f - b.avg_temp_f)[0];
  if (coldest) {
    cards.push({
      title: 'Coldest Snowfall Day', value: `${coldest.avg_temp_f.toFixed(1)}°F`,
      detail: `${formatDateLabel(coldest.date)} · ${formatInches(coldest.snow)}″ snow`,
      record: 'Daily average temperature'
    });
  }
  const streaks = records.map(rec => rec.temperature?.longest).filter(Boolean);
  const longest = streaks.sort((a, b) => b.length - a.length)[0];
  if (longest) {
    cards.push({
      title: 'Longest Freezing Streak', value: `${longest.length} day${longest.length === 1 ? '' : 's'}`,
      detail: `${formatDateLabel(longest.start)} → ${formatDateLabel(longest.end)}`,
      record: 'Daily average ≤ 32°F'
    });
  }
  return cards;
}

function renderSummary(records) {
  if (!summaryEl) return;
  summaryEl.innerHTML = '';

  const byFirstSnow = records.filter((rec) => Number.isInteger(rec.firstSnowDayIndex) && rec.firstSnow instanceof Date);
  const byLastSnow = records.filter((rec) => Number.isInteger(rec.lastSnowDayIndex) && rec.lastSnow instanceof Date);

  const pickByDayIndex = (items, indexKey, findMax) => items.reduce((best, current) => {
    if (!best) return current;
    const bestIndex = best[indexKey];
    const currentIndex = current[indexKey];
    if (currentIndex === bestIndex) {
      return current.startYear < best.startYear ? current : best;
    }
    return findMax ? (currentIndex > bestIndex ? current : best) : (currentIndex < bestIndex ? current : best);
  }, null);

  const earliestFirst = pickByDayIndex(byFirstSnow, 'firstSnowDayIndex', false);

  const latestFirst = pickByDayIndex(byFirstSnow, 'firstSnowDayIndex', true);

  const earliestLast = pickByDayIndex(byLastSnow, 'lastSnowDayIndex', false);

  const latestLast = pickByDayIndex(byLastSnow, 'lastSnowDayIndex', true);

  const longestDrought = records.reduce((best, current) => {
    if (!best) return current;
    return (current.longestLull?.length ?? 0) > (best.longestLull?.length ?? 0) ? current : best;
  }, null);

  const longestStreakRecord = records.reduce((best, current) => {
    if (!best) return current;
    return (current.longestStreak?.length ?? 0) > (best.longestStreak?.length ?? 0) ? current : best;
  }, null);

  const largestDailyRecord = records.reduce((best, current) => {
    const currentVal = current.largestDaily?.value ?? null;
    if (currentVal == null) return best;
    if (!best) return current;
    const bestVal = best.largestDaily?.value ?? null;
    return bestVal == null || currentVal > bestVal ? current : best;
  }, null);

  const snowiestSeason = records.reduce((best, current) => {
    const currentTotal = current.totalSnow ?? 0;
    if (!best) return current;
    const bestTotal = best.totalSnow ?? 0;
    return currentTotal > bestTotal ? current : best;
  }, null);

  const snowiestJanuary = records.reduce((best, current) => {
    const currentTotal = current.januaryTotal;
    if (currentTotal == null) return best;
    if (!best) return current;
    const bestTotal = best.januaryTotal ?? -1;
    return currentTotal > bestTotal ? current : best;
  }, null);

  const mostHeavyDays = records.reduce((best, current) => {
    if (!best) return current;
    return current.heavyDayCount > best.heavyDayCount ? current : best;
  }, null);

  const mostMajorDays = records.reduce((best, current) => {
    if (!best) return current;
    return current.majorDayCount > best.majorDayCount ? current : best;
  }, null);

  const cleanSweepSeasons = records.filter((rec) => rec.allHolidaysSnowed);

  const cards = [];
  const averages = monthlyAverages(records);
  const months = records.flatMap(record => record.months);
  for (const [metric, title] of [['snowDays', 'Most Active Month'], ['tenths', 'Snowiest Month']]) {
    const average = leadingMonths(averages, metric, { month: 'long' });
    const record = leadingMonths(months, metric, { month: 'short', year: 'numeric' });
    if (!record) continue;
    cards.push({
      title,
      value: average ? average.names : record.names,
      detail: average ? `${average.amount} on average` : `${record.amount} recorded`,
      record: average ? `Record · ${record.names} (${record.amount})` : null
    });
  }

  const timelineEvents = [];
  if (earliestFirst?.firstSnow) {
    timelineEvents.push({
      title: 'Earliest First Snow',
      date: earliestFirst.firstSnow,
      season: earliestFirst.label,
      seasonDayIndex: earliestFirst.firstSnowDayIndex,
      type: 'earliest-first'
    });
  }
  if (latestFirst?.firstSnow) {
    timelineEvents.push({
      title: 'Latest First Snow',
      date: latestFirst.firstSnow,
      season: latestFirst.label,
      seasonDayIndex: latestFirst.firstSnowDayIndex,
      type: 'latest-first'
    });
  }
  if (earliestLast?.lastSnow) {
    timelineEvents.push({
      title: 'Earliest Last Snow',
      date: earliestLast.lastSnow,
      season: earliestLast.label,
      seasonDayIndex: earliestLast.lastSnowDayIndex,
      type: 'earliest-last'
    });
  }
  if (latestLast?.lastSnow) {
    timelineEvents.push({
      title: 'Latest Last Snow',
      date: latestLast.lastSnow,
      season: latestLast.label,
      seasonDayIndex: latestLast.lastSnowDayIndex,
      type: 'latest-last'
    });
  }

  if (timelineEvents.length) {
    const sortedEvents = timelineEvents.slice().sort((a, b) => {
      const aIndex = Number.isInteger(a.seasonDayIndex) ? a.seasonDayIndex : 0;
      const bIndex = Number.isInteger(b.seasonDayIndex) ? b.seasonDayIndex : 0;
      return aIndex - bIndex;
    });
    const timeline = document.createElement('div');
    timeline.className = 'record-timeline';
    const track = document.createElement('div');
    track.className = 'timeline-track';
    track.setAttribute('role', 'list');

    sortedEvents.forEach((event) => {
      const item = document.createElement('div');
      item.className = `timeline-event ${event.type ? `is-${event.type}` : ''}`.trim();
      item.setAttribute('role', 'listitem');
      item.setAttribute('aria-label', `${event.title}: ${formatDateLabel(event.date)} (${event.season})`);

      const dot = document.createElement('span');
      dot.className = 'timeline-dot';

      const textWrap = document.createElement('div');
      textWrap.className = 'timeline-event-text';

      const labelEl = document.createElement('span');
      labelEl.className = 'timeline-event-label';
      labelEl.textContent = event.title;

      const dateEl = document.createElement('span');
      dateEl.className = 'timeline-event-date';
      dateEl.textContent = formatDateLabel(event.date);

      const seasonEl = document.createElement('span');
      seasonEl.className = 'timeline-event-season';
      seasonEl.textContent = event.season;

      textWrap.appendChild(labelEl);
      textWrap.appendChild(dateEl);
      textWrap.appendChild(seasonEl);

      item.appendChild(dot);
      item.appendChild(textWrap);
      track.appendChild(item);
    });

    timeline.appendChild(track);
    summaryEl.appendChild(timeline);
  }

  if (longestDrought && (longestDrought.longestLull?.length ?? 0) > 0) {
    const lull = longestDrought.longestLull;
    const range = lull.start && lull.end
      ? `${formatDateLabel(lull.start)} → ${formatDateLabel(lull.end)}`
      : '';
    cards.push({
      title: 'Longest Snow Drought',
      value: `${lull.length} day${lull.length === 1 ? '' : 's'}`,
      detail: range ? `${longestDrought.label} · ${range}` : longestDrought.label
    });
  }

  if (longestStreakRecord && (longestStreakRecord.longestStreak?.length ?? 0) > 0) {
    const streak = longestStreakRecord.longestStreak;
    const range = streak.start && streak.end
      ? `${formatDateLabel(streak.start)} → ${formatDateLabel(streak.end)}`
      : '';
    cards.push({
      title: 'Longest Snow Streak',
      value: `${streak.length} day${streak.length === 1 ? '' : 's'}`,
      detail: range ? `${longestStreakRecord.label} · ${range}` : longestStreakRecord.label
    });
  }

  if (largestDailyRecord && largestDailyRecord.largestDaily?.value != null) {
    const largest = largestDailyRecord.largestDaily;
    const valueLabel = `${formatInches(largest.value)}"`;
    cards.push({
      title: 'Largest Daily Snowfall',
      value: valueLabel,
      detail: largest.date ? `${largestDailyRecord.label} · ${formatDateLabel(largest.date)}` : largestDailyRecord.label
    });
  }

  if (snowiestSeason) {
    cards.push({
      title: 'Snowiest Season',
      value: `${formatInches(snowiestSeason.totalSnow)}"`,
      detail: snowiestSeason.label
    });
  }

  if (snowiestJanuary && snowiestJanuary.januaryTotal != null) {
    const janLabel = snowiestJanuary.januaryYear ? `Jan ${snowiestJanuary.januaryYear}` : 'January';
    cards.push({
      title: 'Snowiest January',
      value: `${formatInches(snowiestJanuary.januaryTotal)}"`,
      detail: `${snowiestJanuary.label} (${janLabel})`
    });
  }

  if (mostHeavyDays) {
    cards.push({
      title: 'Most 2+" Days',
      value: `${mostHeavyDays.heavyDayCount}`,
      detail: mostHeavyDays.label
    });
  }

  if (mostMajorDays) {
    cards.push({
      title: 'Most 6+" Days',
      value: `${mostMajorDays.majorDayCount}`,
      detail: mostMajorDays.label
    });
  }

  if (cleanSweepSeasons.length) {
    cards.push({
      title: 'Holiday Clean Sweep',
      value: `${cleanSweepSeasons.length} season${cleanSweepSeasons.length === 1 ? '' : 's'}`,
      detail: cleanSweepSeasons.map((rec) => rec.label).join(' · ')
    });
  } else {
    cards.push({
      title: 'Holiday Clean Sweep',
      value: 'None yet',
      detail: 'Awaiting a season with measurable snow on every holiday.'
    });
  }

  cards.push(...temperatureRecords(records));
  cards.forEach((card) => {
    const item = document.createElement('div');
    item.className = 'record-summary-item';
    const labelDiv = document.createElement('div');
    labelDiv.className = 'record-label';
    labelDiv.textContent = card.title;
    const valueDiv = document.createElement('div');
    valueDiv.className = 'record-value';
    valueDiv.textContent = card.value;
    item.appendChild(labelDiv);
    item.appendChild(valueDiv);
    for (const text of [card.detail, card.record]) {
      if (!text) continue;
      const detailDiv = document.createElement('div');
      detailDiv.className = 'record-detail';
      detailDiv.textContent = text;
      item.appendChild(detailDiv);
    }
    summaryEl.appendChild(item);
  });
}

function renderTable(records) {
  if (!tableBodyEl) return;
  tableBodyEl.innerHTML = '';
  const sorted = [...records].sort((a, b) => b.startYear - a.startYear);

  sorted.forEach((rec) => {
    const row = document.createElement('tr');

    const longest = rec.longestLull?.length > 0
      ? `${rec.longestLull.length} day${rec.longestLull.length === 1 ? '' : 's'}${rec.longestLull.start && rec.longestLull.end ? ` (${formatDateLabel(rec.longestLull.start)} → ${formatDateLabel(rec.longestLull.end)})` : ''}`
      : '—';
    const streak = rec.longestStreak?.length > 0
      ? `${rec.longestStreak.length} day${rec.longestStreak.length === 1 ? '' : 's'}${rec.longestStreak.start && rec.longestStreak.end ? ` (${formatDateLabel(rec.longestStreak.start)} → ${formatDateLabel(rec.longestStreak.end)})` : ''}`
      : '—';
    const streakState = rec.longestStreak?.length > 0 && rec.longestStreakCount > 1
      ? `Tied (${rec.longestStreakCount} streaks)`
      : '—';
    const streakTotal = rec.longestStreak?.length > 0
      ? `${formatInches(rec.longestStreakTotal)}"`
      : '—';
    const largestDay = rec.largestDaily?.value != null
      ? `${formatInches(rec.largestDaily.value)}"${rec.largestDaily.date ? ` (${formatDateLabel(rec.largestDaily.date)})` : ''}`
      : '—';

    const monthText = metric => {
      const leaders = leadingMonths(rec.months, metric, { month: 'short' });
      return leaders ? `${leaders.names}\n${leaders.amount}` : '—';
    };
    const holidayText = `${rec.holidayHits}/${rec.holidayTotal}` + (rec.allHolidaysSnowed ? ' ✓' : '');

    const cells = [
      rec.label,
      rec.firstSnow ? formatDateLabel(rec.firstSnow) : '—',
      rec.lastSnow ? formatDateLabel(rec.lastSnow) : '—',
      streak,
      streakState,
      streakTotal,
      longest,
      largestDay,
      `${formatInches(rec.totalSnow)}"`,
      String(rec.snowDayCount),
      String(rec.heavyDayCount),
      String(rec.threeInchDayCount),
      String(rec.majorDayCount),
      monthText('snowDays'),
      monthText('tenths'),
      holidayText
    ];

    cells.forEach((text) => {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.appendChild(cell);
    });

    tableBodyEl.appendChild(row);
  });
}

const seasonColors = [
  '#38bdf8', '#fbbf24', '#34d399', '#c4b5fd', '#fb7185',
  '#2dd4bf', '#fb923c', '#a3e635', '#e879f9', '#818cf8',
  '#fdba74', '#67e8f9', '#f9a8d4', '#86efac', '#cbd5e1'
];

function renderTotalsChart(seasons, toggle, interactive) {
  const buttons = new Map();
  if (!totalsChartEl) return buttons;
  totalsChartEl.replaceChildren();
  const maxTotal = Math.max(...seasons.map(season => season.total), 0);

  seasons.forEach(({ year, total, color, isCurrent, lastIndex }) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'record-chart-row' + (isCurrent ? ' is-current' : '');
    row.style.setProperty('--season-color', color);
    row.disabled = !interactive || lastIndex < 0;
    row.setAttribute('aria-pressed', 'false');
    row.setAttribute('aria-controls', 'to-date-chart');
    row.setAttribute('aria-label', `${seasonLabel(year)}, ${lastIndex < 0 ? 'no reports' : formatInches(total) + ' inches'}`);
    row.onclick = () => toggle(year);

    const label = document.createElement('span');
    label.className = 'record-chart-bar-label';
    label.textContent = `${year}–${String(year + 1).slice(-2)}`;

    const track = document.createElement('span');
    track.className = 'record-chart-bar-track';
    const fill = document.createElement('span');
    fill.className = 'record-chart-bar-fill';
    fill.style.width = `${maxTotal ? (total / maxTotal) * 100 : 0}%`;
    track.appendChild(fill);

    const value = document.createElement('span');
    value.className = 'record-chart-bar-value';
    value.textContent = lastIndex < 0 ? '—' : `${formatInches(total)}″`;
    row.append(label, track, value);
    totalsChartEl.appendChild(row);
    buttons.set(year, row);
  });
  return buttons;
}

function todayMarker(todayIndex) {
  return {
    id: 'recordsToday',
    beforeDatasetsDraw({ ctx, chartArea, scales }) {
      const x = scales.x.getPixelForValue(todayIndex);
      const { top, bottom, left, right } = chartArea;
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(186, 230, 253, .65)';
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.fillStyle = '#bae6fd';
      ctx.font = '600 11px system-ui';
      ctx.textAlign = 'center';
      const label = `Today · ${calendar[todayIndex].label}`;
      const half = ctx.measureText(label).width / 2;
      ctx.fillText(label, Math.max(left + half, Math.min(right - half, x)), top - 8);
      ctx.restore();
    }
  };
}

function renderSeasonCharts(records, today) {
  const currentYear = getCurrentSeasonStartYear(today);
  const todayIndex = calendarIndex(today);
  const seasons = [...records].sort((a, b) => b.startYear - a.startYear).map(record => {
    const year = record.startYear;
    const isCurrent = year === currentYear;
    const data = seasonSeries(record, todayIndex, isCurrent);
    const lastIndex = data.findLastIndex(Number.isFinite);
    const age = currentYear - year;
    const color = seasonColors[age] || `hsl(${(age * 137) % 360}, 75%, 72%)`;
    return { year, isCurrent, data, lastIndex, color, total: data[lastIndex] ?? 0 };
  });
  const current = seasons.find(season => season.isCurrent);
  if (totalsDateEl && current) {
    totalsDateEl.textContent = current.lastIndex < 0
      ? `${seasonLabel(currentYear)} · Awaiting first report`
      : `${seasonLabel(currentYear)} · ${formatInches(current.total)}″ through ${calendar[current.lastIndex].label}`;
  }

  const seasonCount = seasons.filter(season => season.lastIndex >= 0).length;
  const interactive = toDateChartEl && typeof Chart !== 'undefined' && seasonCount > 0;
  const selected = new Set();
  const buttons = renderTotalsChart(seasons, toggle, interactive);
  const clearButton = document.getElementById('clear-highlights');
  const ranges = document.querySelector('.record-ranges');
  if (!interactive) {
    toDateLabelEl.textContent = typeof Chart === 'undefined' ? 'Chart unavailable.' : 'No cumulative data available.';
    return;
  }

  const datasets = seasons.map(({ year, color, isCurrent, data, lastIndex }) => ({
    label: seasonLabel(year),
    year,
    data,
    borderColor: color,
    backgroundColor: color,
    borderWidth: isCurrent ? 3 : 1.6,
    pointRadius: point => isCurrent && point.dataIndex === lastIndex ? 4 : 0,
    pointHitRadius: 7,
    spanGaps: true
  }));

  function toggle(year) {
    if (selected.has(year)) selected.delete(year);
    else selected.add(year);
    updateHighlights();
  }

  function updateChartLabel() {
    const { min, max } = toDateChart.options.scales.x;
    const count = selected.size
      ? `${selected.size} highlighted`
      : `${seasonCount} ${seasonCount === 1 ? 'season' : 'seasons'}`;
    toDateLabelEl.textContent = `${calendar[min].label} – ${calendar[max].label} · ${count}`;
  }

  function updateHighlights(previewYear = null) {
    clearButton.disabled = !selected.size;
    datasets.forEach((dataset, index) => {
      const { year, color, isCurrent } = seasons[index];
      const highlighted = selected.has(year) || year === previewYear;
      const dimmed = (selected.size || previewYear !== null) && !highlighted;
      buttons.get(year).setAttribute('aria-pressed', String(selected.has(year)));
      dataset.borderColor = dataset.backgroundColor = dimmed ? 'rgba(148,163,184,.2)' : color;
      const defaultWidth = isCurrent ? 3 : 1.6;
      dataset.borderWidth = highlighted ? 3.2 : dimmed ? 1 : defaultWidth;
      dataset.order = highlighted ? -1 : 0;
    });
    // Compare selected seasons on the same date. Otherwise identify just the nearest line.
    const tooltip = toDateChart.options.plugins.tooltip;
    tooltip.mode = selected.size ? 'index' : 'nearest';
    tooltip.axis = selected.size ? 'x' : 'xy';
    updateChartLabel();
    toDateChart.update('none');
  }

  function setRange(mode) {
    const { min, max } = chartRange(mode, todayIndex);
    for (const button of ranges.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.range === mode));
    }
    toDateChart.options.scales.x.min = min;
    toDateChart.options.scales.x.max = max;
    updateChartLabel();
    toDateChart.update('none');
  }

  // Preview a season while browsing the totals, without disturbing pinned comparisons.
  buttons.forEach((button, year) => {
    if (button.disabled) return;
    button.onpointerenter = event => {
      if (event.pointerType === 'mouse' && !selected.size) updateHighlights(year);
    };
    button.onpointerleave = event => {
      if (event.pointerType === 'mouse' && !selected.size) updateHighlights();
    };
  });
  clearButton.onclick = () => {
    selected.clear();
    updateHighlights();
  };
  for (const button of ranges.querySelectorAll('button')) {
    button.onclick = () => setRange(button.dataset.range);
  }

  function nearLine(event, points) {
    const point = points[0]?.element;
    return point && Math.abs(point.x - event.x) <= 16 && Math.abs(point.y - event.y) <= 10;
  }
  const grid = { color: 'rgba(148,163,184,.14)' };
  const tickColor = '#afbed2';
  if (toDateChart) toDateChart.destroy();
  toDateChartEl.parentElement.hidden = false;
  ranges.hidden = false;
  clearButton.hidden = false;
  document.getElementById('highlight-help').hidden = false;
  toDateChart = new Chart(toDateChartEl, {
    type: 'line',
    data: { labels: calendar.map(day => day.label), datasets },
    plugins: [todayMarker(todayIndex)],
    options: {
      animation: false,
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 22 } },
      interaction: { mode: 'nearest', intersect: false },
      onClick(event, points) {
        if (nearLine(event, points)) toggle(datasets[points[0].datasetIndex].year);
      },
      onHover(event, points) {
        toDateChartEl.style.cursor = nearLine(event, points) ? 'pointer' : 'default';
      },
      scales: {
        x: {
          grid,
          afterBuildTicks(scale) {
            if (scale.max - scale.min > 65) {
              scale.ticks = scale.ticks.filter(tick => calendar[tick.value].key.endsWith('-01'));
            }
          },
          ticks: {
            color: tickColor,
            maxRotation: 0,
            autoSkipPadding: 12,
            callback(value) {
              const label = calendar[value].label;
              return this.max - this.min > 65 ? label.split(' ')[0] : label;
            }
          }
        },
        y: {
          beginAtZero: true,
          grid,
          ticks: { color: tickColor, callback: value => `${formatInches(value)}″` }
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: (item, index) => selected.size ? selected.has(item.dataset.year) : index === 0,
          callbacks: {
            label: item => `${item.dataset.label}   ${formatInches(item.parsed.y)}″`
          }
        }
      }
    }
  });
  setRange('full');
}

async function fetchSeasonData(startYear) {
  const res = await fetch(`snowdata.php?v=3&startYear=${encodeURIComponent(startYear)}`);
  if (!res.ok) {
    throw new Error(`Failed to load season ${startYear}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error);
  }
  return json;
}

async function initRecords() {
  try {
    const today = new Date();
    const years = [];
    for (let year = FIRST_SEASON_YEAR; year <= getCurrentSeasonStartYear(today); year++) years.push(year);
    const fetchPromises = years.map((year) => fetchSeasonData(year)
      .then((json) => computeSeasonStats(json, year))
      .catch((err) => {
        console.error('Failed to compute stats for season', year, err);
        return null;
      }));

    const results = await Promise.all(fetchPromises);
    const records = results.filter(Boolean);

    if (!records.length) {
      if (loadingEl) {
        loadingEl.textContent = 'Unable to load season records right now.';
      }
      return;
    }

    if (loadingEl) {
      loadingEl.hidden = true;
    }
    if (summaryEl) {
      summaryEl.hidden = false;
    }

    renderSummary(records);
    renderTable(records);
    renderSeasonCharts(records, today);

    if (footerUpdatedEl) {
      const latestDate = records.reduce((best, rec) => {
        if (!rec.dataLastUpdated) return best;
        if (!best) return rec.dataLastUpdated;
        return rec.dataLastUpdated > best ? rec.dataLastUpdated : best;
      }, null);
      const label = latestDate ? formatDateLabel(latestDate) : null;
      footerUpdatedEl.textContent = label
        ? `Data updated ${label}`
        : `Aggregated from ${records.length} season${records.length === 1 ? '' : 's'}`;
    }
  } catch (err) {
    console.error('Failed to initialize records page', err);
    if (loadingEl) {
      loadingEl.hidden = false;
      loadingEl.textContent = 'Unable to load season records right now.';
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initRecords, { once: true });
} else {
  initRecords();
}
