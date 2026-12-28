const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

function contextFor(page) {
  const context = vm.createContext({
    document: { getElementById: () => null },
    console: { warn() {}, error() {} }
  });
  vm.runInContext(read('guess-utils.js'), context);
  vm.runInContext(read('temperature.js'), context);
  vm.runInContext(page === 'dashboard'
    ? read('app.js').split('// init page')[0]
    : read('winners.html').match(/<script>([\s\S]*?)<\/script>/)[1], context);
  return context;
}

test('dashboard includes the entire last day and completes at July 1 midnight', () => {
  const context = contextFor('dashboard');
  for (const [now, expected] of [
    ['2025-06-30T23:59:59', 'pre'],
    ['2025-07-01T00:00:00', 'active'],
    ['2026-06-30T00:00:00', 'active'],
    ['2026-06-30T12:00:00', 'active'],
    ['2026-06-30T23:59:59.999', 'active'],
    ['2026-07-01T00:00:00', 'done']
  ]) {
    context.nowIso = now;
    assert.equal(vm.runInContext(
      "getStage(new Date(nowIso), parseISODate('2025-07-01'), parseISODate('2026-06-30'))",
      context
    ), expected, now);
  }
});

test('daily snowfall cards count each qualifying day at every threshold it reaches', () => {
  const context = contextFor('dashboard');
  const ids = ['two-plus-days-value', 'three-plus-days-value', 'six-plus-days-value'];
  const cards = Object.fromEntries(ids.map(id => [id, {}]));
  context.document.getElementById = id => cards[id];
  let time = 0;
  context.requestAnimationFrame = step => step(time += 1000);
  const counts = () => ids.map(id => cards[id].textContent);

  context.updateSnowDayCounts([null, 0, 1.9, 2, 2.9, 3, 5.9, 6, 8]);
  assert.deepEqual(counts(), ['6', '4', '2']);
  context.updateSnowDayCounts([2.9, 0, null]);
  assert.deepEqual(counts(), ['1', '0', '0']);
  context.updateSnowDayCounts(null);
  assert.deepEqual(counts(), ['--', '--', '--']);
});

test('dashboard shows 30 days beyond the latest report and allows zooming out to the full season', () => {
  const context = contextFor('dashboard');
  const canvas = { getContext: () => ({}) };
  const message = { style: {} };
  context.document.getElementById = id => id === 'snowChart' ? canvas : message;
  context.window = { ChartZoom: {} };
  let chart;
  context.Chart = function (_, config) { chart = config; this.destroy = () => {}; };
  const labels = Array.from({ length: 365 }, (_, i) =>
    new Date(Date.UTC(2026, 6, 1 + i)).toISOString().slice(0, 10)
  );
  function drawThrough(lastReport) {
    const daily = labels.map(date => {
      if (date > lastReport) return null;
      return date === '2026-11-23' ? 0.1 : 0;
    });
    let total = 0;
    const cumulative = daily.map(snow => snow === null ? null : (total += snow));
    context.drawChart(labels, daily, cumulative);
  }

  drawThrough('2026-12-15');
  const { x } = chart.options.scales;
  assert.equal(chart.data.labels[x.min], '2026-11-23');
  assert.equal(chart.data.labels[x.max], '2027-01-14');
  const limits = chart.options.plugins.zoom.limits.x;
  assert.equal(chart.data.labels[limits.min], '2026-07-01');
  assert.equal(chart.data.labels[limits.max], '2027-06-30');
  assert.equal(message.style.display, 'none');

  // A late report must not extend the outlook beyond the snow year.
  drawThrough('2027-06-20');
  assert.equal(chart.data.labels[chart.options.scales.x.max], '2027-06-30');

  drawThrough('2026-11-22');
  assert.equal(chart.options.scales.x.min, 0);
  assert.equal(chart.options.scales.x.max, labels.length - 1);
  assert.equal(message.style.display, 'flex');
});

function setClock(context, now) {
  context.nowIso = now;
  vm.runInContext(`Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [nowIso])); }
    static now() { return new Date().getTime(); }
  }`, context);
}

test('projections rank cumulative snow by date and include the latest completed season', async () => {
  const context = contextFor('dashboard');
  setClock(context, '2026-12-28T12:00:00');
  const requested = [];
  context.fetch = async url => {
    const year = Number(new URL(url, 'https://example.test/').searchParams.get('startYear'));
    requested.push(year);
    if (year < 2022) return { ok: false };
    const daily = [
      { date: `${year}-12-27`, snow: 10 }, // already covered by this season's observations
      { date: `${year}-12-28`, snow: [0, 2, 4, 6][year - 2022] },
      { date: `${year + 1}-01-02`, snow: [12, 6, 1, 0][year - 2022] },
      { date: `${year + 1}-06-30`, snow: 0 }
    ];
    return { ok: true, json: async () => ({ daily }) };
  };
  const daily = [
    { date: '2026-12-01', snow: 1.2 },
    { date: '2026-12-27', snow: 5.5 },
    { date: '2026-12-28', snow: null }
  ];
  const prediction = await context.calculateSnowfallPrediction(
    { season_end: '2027-06-30', daily }, context.determineLastDataDate(daily)
  );
  assert.deepEqual(requested, Array.from({ length: 14 }, (_, i) => 2012 + i));
  assert.equal(prediction.seasonCount, 4);
  const { dates, low, middle, high } = prediction.projectionData;
  const at = date => [low, middle, high].map(series => series[dates.indexOf(date)]);
  assert.equal(dates.length, 186);
  assert.deepEqual(at('2026-12-27'), [6.7, 6.7, 6.7]);
  assert.deepEqual(at('2026-12-28'), [8.2, 9.7, 11.2]);
  assert.deepEqual(at('2027-01-01'), at('2026-12-28'));
  // The four cumulative additions now sort to 5, 6, 8, 12 inches.
  assert.deepEqual(at('2027-01-02'), [12.45, 13.7, 15.7]);
  assert.deepEqual(at('2027-06-30'), at('2027-01-02'));
  assert.deepEqual([prediction.low, prediction.middle, prediction.high], at('2027-06-30'));
});

test('projections skip failed or unreported histories but include measured zero snowfall', async () => {
  const context = contextFor('dashboard');
  setClock(context, '2027-01-15T12:00:00');
  const current = { season_end: '2027-06-30', daily: [{ date: '2027-01-14', snow: 7 }] };
  const predict = () => context.calculateSnowfallPrediction(current, context.parseISODate('2027-01-14'));
  context.fetch = async url => {
    const year = Number(new URL(url, 'https://example.test/').searchParams.get('startYear'));
    if (year === 2012) throw new Error('Network failure');
    if (year === 2013) return { ok: false };
    if (year === 2014) return { ok: true, json: async () => ({ error: 'ACIS unavailable' }) };
    if (year === 2015) return { ok: true, json: async () => ({ daily: [] }) };
    return { ok: true, json: async () => ({ daily: [
      { date: `${year}-12-31`, snow: 5 },
      { date: `${year + 1}-01-15`, snow: null }
    ] }) };
  };
  assert.equal(await predict(), null);
  context.setCachedSeasonData(2024, { daily: [{ date: '2025-01-15', snow: 0 }] });
  context.setCachedSeasonData(2025, { daily: [{ date: '2026-01-15', snow: 4 }] });
  context.setCachedSeasonData(2026, { daily: [{ date: '2027-01-15', snow: 50 }] });
  const result = await predict();
  assert.equal(result.seasonCount, 2);
  assert.deepEqual([result.low, result.middle, result.high], [8, 9, 10]);
});

test('projections keep March dates aligned across leap years', async () => {
  const context = contextFor('dashboard');
  context.fetch = async () => ({ ok: false });
  context.setCachedSeasonData(2023, { daily: [
    { date: '2024-02-29', snow: 4 }, { date: '2024-03-01', snow: 2 }
  ] });
  context.setCachedSeasonData(2024, { daily: [{ date: '2025-03-01', snow: 2 }] });
  async function firstDays(year, day) {
    const date = `${year}-02-${day}`;
    const result = await context.calculateSnowfallPrediction(
      { season_end: `${year}-06-30`, daily: [{ date, snow: 1 }] }, context.parseISODate(date)
    );
    return Array.from(result.projectionData.middle.slice(0, 3));
  }
  assert.deepEqual(await firstDays(2027, 28), [1, 5, 5]);
  assert.deepEqual(await firstDays(2028, 28), [1, 3, 5]);
  assert.deepEqual(await firstDays(2028, 29), [1, 3, 3]);
});

test('temperature cards and chart use their own latest report and share snowfall history requests', async () => {
  const context = contextFor('dashboard');
  setClock(context, '2026-12-28T12:00:00');
  const elements = {
    'loading-overlay': { style: {} }, 'largest-storm-note': {}, snowChart: { getContext: () => ({}) },
    'temperature-average': {}, 'temperature-average-title': {}, 'temperature-average-value': {},
    'temperature-comparison': {}, 'temperature-average-note': {},
    'temperature-streak': {}, 'temperature-streak-title': {}, 'temperature-streak-value': {},
    'temperature-streak-note': {}, 'temperature-panel': { hidden: true }
  };
  context.document.getElementById = id => elements[id];
  context.AbortController = AbortController;
  context.syncDataLinks = context.updateContestResults = () => {};
  context.getMissingPattern = () => null;
  let chart, projection;
  context.Chart = function (_, config) { chart = config; this.destroy = () => {}; };
  context.updatePredictionDisplay = data => { projection = data; };
  const requests = [];
  context.fetch = async url => {
    const year = Number(new URL(url, 'https://example.test/').searchParams.get('startYear'));
    requests.push(year);
    const daily = Array.from({ length: 8 }, (_, i) => ({
      date: `${year}-12-${21 + i}`,
      snow: year === 2026 && i >= 6 ? null : 1,
      avg_temp_f: year === 2026 ? (i === 7 ? null : 32) : 20
    }));
    return { ok: true, json: async () => ({
      daily, season_start: `${year}-07-01`, season_end: `${year + 1}-06-30`
    }) };
  };
  await context.loadSeason(2026);
  assert.equal(requests.length, 15);
  assert.equal(projection.projectionStartDate, '2026-12-26');
  assert.equal(projection.seasonCount, 14);
  assert.equal(elements['temperature-average-value'].textContent, '32.0°F');
  assert.match(elements['temperature-comparison'].textContent, /12.0°F warmer/);
  assert.match(elements['temperature-average-note'].textContent, /14 prior seasons/);
  assert.equal(elements['temperature-streak-value'].textContent, '7 days');
  assert.match(elements['temperature-streak-note'].textContent, /Dec 27/);
  const hover = index => chart.options.plugins.tooltip.callbacks.afterBody([{ dataIndex: index }]);
  assert.equal(hover(6), undefined);
  elements['temperature-panel'].hidden = false;
  assert.match(hover(6), /32.0°F/);
  assert.equal(hover(7), undefined);
  context.updateTemperatureDisplay(null);
  assert.equal(elements['temperature-average'].hidden, true);
  assert.equal(elements['temperature-streak'].hidden, true);
});

test('only unreported days before today are marked missing on the dashboard', async () => {
  const context = contextFor('dashboard');
  setClock(context, '2027-01-03T23:59:59.999');
  const daily = [
    { date: '2027-01-01', snow: null },
    { date: '2027-01-02', snow: 0 },
    { date: '2027-01-03', snow: null },
    { date: '2027-01-04', snow: null }
  ];
  const elements = {
    'loading-overlay': { style: {} }, 'largest-storm-note': {},
    snowChart: { getContext: () => ({}) }
  };
  context.document.getElementById = id => elements[id];
  context.AbortController = AbortController;
  context.fetch = async () => ({ json: async () => ({ daily }) });
  context.syncDataLinks = () => {};
  context.updateContestResults = () => {};
  context.getMissingPattern = () => null;
  let chart;
  context.Chart = function (_, config) { chart = config; this.destroy = () => {}; };
  const warning = dataIndex => chart.options.plugins.tooltip.callbacks.beforeBody([{ dataIndex }]);

  await context.loadSeason(2026);
  assert.match(warning(0)[0], /missing data/);
  assert.equal(warning(1), undefined);
  assert.equal(warning(2), undefined);
  assert.equal(warning(3), undefined);
  const { filter } = chart.options.plugins.tooltip;
  assert.equal(filter({ raw: null }), false);
  assert.equal(filter({ raw: 0 }), true);

  context.nowIso = '2027-01-04T00:00:00';
  await context.loadSeason(2026);
  assert.match(warning(0)[0], /missing data/);
  assert.equal(warning(1), undefined);
  assert.match(warning(2)[0], /missing data/);
  assert.equal(warning(3), undefined);
});

async function loadWinners(now, failedYear, failure) {
  const context = contextFor('winners');
  setClock(context, now);
  const loading = { style: {} };
  const container = {};
  context.document.getElementById = id => id === 'loading-text' ? loading : container;
  const cards = [];
  const requested = [];
  context.renderSeasonCard = (_, info) => cards.push(info);
  context.fetch = async url => {
    if (!url.startsWith('snowdata.php')) {
      return { ok: true, text: async () => read(url) };
    }
    assert.ok(url.includes('v=2'), 'bypass old immutable browser responses');
    const year = Number(new URL(url, 'https://example.test/').searchParams.get('startYear'));
    requested.push(year);
    if (year === failedYear) {
      if (failure === 'network') throw new Error('Network failed');
      if (failure === 'api') return { ok: true, json: async () => ({ error: 'ACIS unavailable' }) };
      return { ok: false };
    }
    return { ok: true, json: async () => ({
      season_start: `${year}-07-01`, season_end: `${year + 1}-06-30`,
      seasonal_total_in: 58.4
    }) };
  };
  await context.loadWinners();
  return { cards, loading, requested };
}

test('Past Winners keeps June 30 active and completes on July 1', async () => {
  for (const now of ['2026-06-30T12:00:00', '2026-06-30T23:59:59.999']) {
    const { cards } = await loadWinners(now);
    const season = cards.find(card => card.startYear === 2025);
    assert.equal(season.statusText, 'Season in progress.');
    assert.match(season.seasonText, /Season leader/);
  }
  const { cards } = await loadWinners('2026-07-01T00:00:00');
  const season = cards.find(card => card.startYear === 2025);
  assert.match(season.statusText, /Season completed/);
  assert.match(season.seasonText, /Season winner.*Jeremy Miller/);
});

for (const failure of ['network', 'http', 'api']) {
  test(`Past Winners continues after an old season ${failure} failure`, async () => {
    const { cards, loading, requested } = await loadWinners('2026-11-02T12:00:00', 2012, failure);
    assert.equal(requested.length, 15);
    assert.equal(cards.length, 15);
    assert.equal(cards[0].startYear, 2026);
    assert.match(cards.find(card => card.startYear === 2025).seasonText, /Season winner.*Jeremy Miller/);
    assert.equal(cards.at(-1).statusText, 'Data unavailable.');
    assert.equal(loading.style.display, 'none');
  });
}
