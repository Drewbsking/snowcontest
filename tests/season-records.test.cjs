const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function loadRecords() {
  const element = () => ({
    style: { setProperty() {} }, children: [],
    append(...items) { this.children.push(...items); },
    appendChild(item) { this.append(item); },
    replaceChildren() { this.children = []; },
    setAttribute(name, value) { this[name] = value; }
  });
  const ranges = ['today', 'to-date', 'full'].map(range => ({ ...element(), dataset: { range } }));
  const controls = { querySelectorAll: () => ranges };
  const tableBody = element();
  const ids = {};
  const context = vm.createContext({
    document: {
      readyState: 'loading', addEventListener() {}, createElement: element,
      getElementById: id => ids[id] ??= element(),
      querySelector: selector => selector === '.record-ranges' ? controls : tableBody
    },
    Chart: function (_, config) { Object.assign(this, config); this.update = () => {}; }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'temperature.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'records.js'), 'utf8'), context);
  ids['to-date-chart'].parentElement = element();
  return { context, ids, ranges, tableBody };
}

test('Season Snapshot counts each snow day at every threshold it reaches across the whole season', () => {
  const { context, tableBody } = loadRecords();
  const daily = [
    { date: '2025-11-23', snow: 0.1 },
    { date: '2025-12-01', snow: 0 },
    { date: '2025-12-02', snow: 2 },
    { date: '2026-01-10', snow: 2.9 },
    { date: '2026-01-11', snow: 3 },
    { date: '2026-02-05', snow: 5.9 },
    { date: '2026-03-12', snow: 6 },
    { date: '2026-03-13', snow: null }
  ];
  const record = context.computeSeasonStats({ daily }, 2025);
  assert.equal(record.januaryTotal, 5.9);
  context.renderTable([record]);
  const cells = tableBody.children[0].children.map(cell => cell.textContent);
  assert.deepEqual(cells.slice(8, 13), ['19.9"', '6', '5', '3', '1']);
  assert.deepEqual(cells.slice(13, 15), ['Jan\n2 days', 'Mar\n6″']);
});

test('monthly leaders preserve ties in days and inches and leave snowless seasons blank', () => {
  const { context, tableBody } = loadRecords();
  const daily = [
    { date: '2024-12-12', snow: 0.1 },
    { date: '2024-12-13', snow: 0.2 },
    { date: '2025-01-01', snow: 0.3 },
    { date: '2025-02-01', snow: 0.1 },
    { date: '2025-02-02', snow: 0.1 }
  ];
  context.renderTable([
    context.computeSeasonStats({ daily }, 2024),
    context.computeSeasonStats({ daily: [
      { date: '2023-12-01', snow: 0 }, { date: '2024-01-01', snow: null }
    ] }, 2023)
  ]);
  const leaders = tableBody.children.map(row => row.children.slice(13, 15).map(cell => cell.textContent));
  assert.deepEqual(leaders, [['Dec, Feb\n2 days each', 'Dec, Jan\n0.3″ each'], ['—', '—']]);
});

test('monthly averages include dry months and exclude incomplete months and the active season', () => {
  const { context, ids } = loadRecords();
  vm.runInContext(`Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : ['2024-12-28T12:00:00'])); }
  }`, context);
  const month = (year, number, amounts) => Array.from(
    { length: new Date(year, number, 0).getDate() },
    (_, i) => ({
      date: new Date(Date.UTC(year, number - 1, i + 1)).toISOString().slice(0, 10),
      snow: i < amounts.length ? amounts[i] : 0
    })
  );
  const records = [
    context.computeSeasonStats({ daily: [
      ...month(2023, 1, [1, 1, 1, 1]), ...month(2023, 2, [5])
    ] }, 2022),
    context.computeSeasonStats({ daily: [
      ...month(2024, 1, []), ...month(2024, 2, [7]),
      ...month(2024, 3, [3, 3, 3, null])
    ] }, 2023),
    context.computeSeasonStats({ daily: month(2024, 11, [3, 3, 3, 3, 3]) }, 2024)
  ];
  context.renderSummary(records);
  const cards = ids['record-summary'].children.filter(item => item.className === 'record-summary-item');
  const details = title => cards.find(card => card.children[0].textContent === title)
    .children.slice(1).map(el => el.textContent);
  assert.deepEqual(details('Most Active Month'), ['January', '2 days on average', 'Record · Nov 2024 (5 days)']);
  assert.deepEqual(details('Snowiest Month'), ['February', '6″ on average', 'Record · Nov 2024 (15″)']);
});

test('temperature records require complete Dec–Feb averages but can use individual reported snow days and streaks', () => {
  const { context } = loadRecords();
  const winter = (year, days, value) => Array.from({ length: days }, (_, i) => ({
    date: new Date(Date.UTC(year, 11, 1 + i)).toISOString().slice(0, 10),
    avg_temp_f: value, snow: 0
  }));
  const leap = winter(2019, 91, 20);
  leap[90].avg_temp_f = 29.1;
  const partial = winter(2021, 90, -8);
  partial[1].avg_temp_f = null;
  partial[2].avg_temp_f = -9;
  partial[2].snow = 0.1;
  const records = [
    context.computeSeasonStats({ daily: leap }, 2019),
    context.computeSeasonStats({ daily: winter(2020, 90, 38) }, 2020),
    context.computeSeasonStats({ daily: partial }, 2021),
    context.computeSeasonStats({ daily: winter(2023, 90, 55) }, 2023)
  ];
  assert.equal(records[2].temperature.winterAverage, null);
  assert.equal(records[3].temperature.winterAverage, null);
  const cards = Object.fromEntries(context.temperatureRecords(records).map(card => [card.title, card]));
  assert.equal(cards['Coldest Winter'].value, '20.1°F');
  assert.equal(cards['Warmest Winter'].value, '38.0°F');
  assert.equal(cards['Coldest Snowfall Day'].value, '-9.0°F');
  assert.equal(cards['Longest Freezing Streak'].value, '91 days');
  assert.equal(context.temperatureRecords([context.computeSeasonStats({ daily: [] }, 2020)]).length, 0);
});

test('records align leap and non-leap winters by date and stop at the latest observation', () => {
  const { context } = loadRecords();
  const march = context.calendarIndex(new Date(2027, 2, 1));
  const series = (year, isCurrent) => {
    const daily = [
      { date: `${year}-02-28`, snow: 1, seasonal_cum: 1 },
      ...(year === 2024 ? [{ date: '2024-02-29', snow: 2, seasonal_cum: 3 }] : []),
      { date: `${year}-03-01`, snow: 0, seasonal_cum: year === 2024 ? 3 : 1 },
      { date: `${year}-03-02`, snow: null, seasonal_cum: 1 },
      { date: `${year}-03-03`, snow: 2, seasonal_cum: 3 }
    ];
    const record = context.computeSeasonStats({ daily }, year - 1);
    return Array.from(context.seasonSeries(record, march + 1, isCurrent).slice(march - 2, march + 3));
  };
  assert.deepEqual(series(2024, false), [1, 3, 3, null, 3]);
  assert.deepEqual(series(2027, true), [1, null, 1, null, null]);
});

test('records support multi-season comparisons across all date ranges and clear highlights', () => {
  const { context, ids, ranges } = loadRecords();
  const records = [2024, 2025, 2026].map(year => context.computeSeasonStats({
    daily: [{ date: `${year}-12-27`, snow: 6.7, seasonal_cum: 6.7 }]
  }, year));
  context.renderSeasonCharts(records, new Date(2026, 11, 28));
  const chart = vm.runInContext('toDateChart', context);
  const { datasets, labels } = chart.data;
  const visible = () => [labels[chart.options.scales.x.min], labels[chart.options.scales.x.max]];
  const [today, toDate, full] = ranges;
  const buttons = ids['season-total-chart'].children;
  const clear = ids['clear-highlights'];
  assert.deepEqual(visible(), ['Jul 1', 'Jun 30']);
  assert.match(ids['season-total-date'].textContent, /6.7″ through Dec 27/);
  buttons[0].onclick();
  const point = { x: 50, y: 20 };
  chart.options.onClick(point, [{ datasetIndex: 1, element: point }]);
  today.onclick();
  assert.deepEqual(visible(), ['Dec 13', 'Jan 12']);
  assert.deepEqual(buttons.map(row => row['aria-pressed']), ['true', 'true', 'false']);
  assert.ok(datasets[0].borderWidth > datasets[2].borderWidth);
  assert.ok(datasets[1].borderWidth > datasets[2].borderWidth);
  assert.equal(chart.options.plugins.tooltip.mode, 'index');
  toDate.onclick();
  assert.deepEqual(visible(), ['Jul 1', 'Dec 28']);
  full.onclick();
  assert.deepEqual(visible(), ['Jul 1', 'Jun 30']);
  assert.equal(buttons[1]['aria-pressed'], 'true');
  clear.onclick();
  assert.ok(buttons.every(row => row['aria-pressed'] === 'false'));
  assert.equal(clear.disabled, true);
  assert.equal(chart.options.plugins.tooltip.mode, 'nearest');
});
