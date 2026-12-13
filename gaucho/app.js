/* GAUCHO's page: the password, the list of the objects, one object.
   Every data file is gzipped then encrypted (AES-GCM, key from the password
   by PBKDF2-SHA256: data/salt.json); nothing is readable without it. */
'use strict';

const $ = (id) => document.getElementById(id);
const COLOURS = ['#62c2ff', '#6ce2ad', '#ffb454', '#ff7a90', '#b48cff', '#f5e663',
  '#4fd1c5', '#f78fb3', '#a3e635', '#fda4af', '#93c5fd', '#fcd34d'];
const KEY_STORE = 'gaucho_key_v1';
let KEY = null;
let INDEX = null;
const CACHE = {};

// ── the key ───────────────────────────────────────────────────────────────
async function saltInfo() {
  const answer = await fetch('data/salt.json', { cache: 'no-cache' });
  return answer.json();
}

async function keyFromPassword(password) {
  const info = await saltInfo();
  const salt = Uint8Array.from(atob(info.salt), (c) => c.charCodeAt(0));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password),
    'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: info.rounds, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
}

async function remember(key) {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  localStorage.setItem(KEY_STORE, btoa(String.fromCharCode(...raw)));
}

async function remembered() {
  const said = localStorage.getItem(KEY_STORE);
  if (!said) return null;
  const raw = Uint8Array.from(atob(said), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['decrypt']);
}

async function decrypt(path, key = KEY) {
  const answer = await fetch(path, { cache: 'no-cache' });
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
  const all = new Uint8Array(await answer.arrayBuffer());
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12));
  const stream = new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function decryptJSON(path, key = KEY) {
  return JSON.parse(new TextDecoder().decode(await decrypt(path, key)));
}

async function open(key) {
  INDEX = await decryptJSON('data/index.bin', key);
  KEY = key;
  $('gate').hidden = true;
  $('logout').hidden = false;
  $('updated').textContent = 'updated ' + (INDEX.updated || '').replace('T', ' ').slice(0, 16);
  route();
}

async function start() {
  $('gate_form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('gate_said').textContent = 'opening...';
    try {
      const key = await keyFromPassword($('password').value);
      await open(key);
      await remember(key);
      $('gate_said').textContent = '';
    } catch (err) {
      $('gate_said').textContent = 'That password opens nothing here.';
    }
  });
  $('logout').onclick = () => { localStorage.removeItem(KEY_STORE); location.reload(); };
  window.addEventListener('hashchange', route);
  const key = await remembered().catch(() => null);
  if (key) {
    try { await open(key); return; } catch (err) { localStorage.removeItem(KEY_STORE); }
  }
  $('gate').hidden = false;
}

function route() {
  if (!KEY) return;
  const hash = decodeURIComponent(location.hash || '#/');
  const match = hash.match(/^#\/o\/(.+)$/);
  if (match) showObject(match[1]);
  else showIndex();
}

// ── helpers ───────────────────────────────────────────────────────────────
function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined) node.append(kid);
  return node;
}
const fmt = (x, d = 1) => (x === null || x === undefined || Number.isNaN(x)) ? '' : Number(x).toFixed(d);
const dist = (plx) => (plx ? 1000 / plx : null);
function tile(label, value, sub) {
  return el('div', { class: 'stat' }, el('div', { class: 'label', text: label }),
    el('div', { class: 'value', text: value === null || value === undefined || value === '' ? '-' : String(value) }),
    sub ? el('div', { class: 'sub', text: sub }) : null);
}
function card(cls, title, ...kids) {
  return el('section', { class: `card ${cls}` }, title ? el('h2', {}, ...[].concat(title)) : null, ...kids);
}
const PLOT_LAYOUT = {
  paper_bgcolor: 'rgba(0,0,0,0)', plot_bgcolor: 'rgba(4,8,16,0.35)',
  font: { family: 'Space Grotesk, sans-serif', size: 11, color: '#e8eef8' },
  margin: { l: 52, r: 8, t: 6, b: 36 },
  xaxis: { gridcolor: 'rgba(200,220,255,0.08)', zerolinecolor: 'rgba(200,220,255,0.2)' },
  yaxis: { gridcolor: 'rgba(200,220,255,0.08)', zerolinecolor: 'rgba(200,220,255,0.2)' },
  legend: { orientation: 'h', y: 1.0, yanchor: 'bottom', font: { size: 10 } },
  hoverlabel: { font: { family: 'IBM Plex Mono, monospace', size: 10 } },
};
const PLOT_CONFIG = { displaylogo: false, responsive: true,
  modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'],
  toImageButtonOptions: { format: 'svg' } };
function layout(extra) {
  const out = JSON.parse(JSON.stringify(PLOT_LAYOUT));
  for (const [k, v] of Object.entries(extra || {})) out[k] = (typeof v === 'object' && !Array.isArray(v) && out[k]) ? Object.assign(out[k], v) : v;
  return out;
}
const STAGES = { new: ['queued', ''], linked: ['queued', ''], fetching: ['archives', 'run'],
  fetched: ['LBL', 'run'], published: ['done', 'good'], nothing: ['too few spectra', ''] };

// ── the list of the objects ───────────────────────────────────────────────
let SORT = { key: 'object', up: true };
let FILTER = '';
let SAMPLE = 'all';
const SAMPLES = { all: ['all', () => true], census: ['< 0.2 M☉ within 20 pc', (r) => !!r.census],
  nights: ['M4 and later, > 20 nights', (r) => r.nights] };

function showIndex() {
  const view = $('view');
  view.replaceChildren();
  const rows = INDEX.objects;
  const census = INDEX.census || {};
  const done = rows.filter((r) => r.published).length;
  const running = rows.reduce((n, r) => n + r.running.length, 0);
  const failed = rows.reduce((n, r) => n + r.failed.length, 0);
  const tiles = el('div', { class: 'tiles' },
    tile('objects', rows.length, 'with spectra of ours or public data'),
    tile('published', done, `${rows.filter((r) => !r.published && r.stage !== 'nothing').length} to come`),
    census.targets ? tile('census', `${census.asked} / ${census.targets}`, `archives asked; ${census.nothing} with nothing`) : null,
    tile('LBL runs going', running), tile('LBL runs failed', failed),
    tile('SPIRou nights', rows.reduce((n, r) => n + ((r.survey.SPIROU || {}).n_nights || 0), 0)),
    tile('NIRPS nights', rows.reduce((n, r) => n + ((r.survey.NIRPS_HE || {}).n_nights || 0), 0)));
  const filter = el('input', { type: 'text', placeholder: 'filter: name, type, instrument', value: FILTER,
    oninput: (e) => { FILTER = e.target.value; drawTable(); } });
  const wrap = el('div', { class: 'table-wrap' });
  const samples = el('span', { class: 'row' });
  const count = el('span', { class: 'hint' });
  function drawSamples() {
    samples.replaceChildren(...Object.entries(SAMPLES).map(([key, [name]]) => el('button', { type: 'button',
      class: `button ${SAMPLE === key ? 'on' : ''}`, text: name, onclick: () => { SAMPLE = key; drawSamples(); drawTable(); } })));
  }
  view.append(el('div', { class: 'grid' },
    card('s12', ['GAUCHO', el('span', { class: 'hint', text: 'two samples: the M4 and later of our APERO trees with more than 20 nights of SPIRou or NIRPS, and every object below 0.2 M☉ within 20 pc (Kirkpatrick et al. 2024) that has spectra of ours or public data; a row opens its page' })],
      tiles),
    card('s12', ['Objects', samples, filter, count], wrap)));

  const columns = [
    ['object', 'object'], ['spt', 'type'], ['teff', 'Teff'], ['mass', 'mass (M☉)'], ['dist', 'd (pc)'],
    ['spirou', 'SPIRou n / nights'], ['nirps', 'NIRPS n / nights'], ['datasets', 'datasets'],
    ['robust', 'best robust rms'], ['state', 'state']];
  function value(r, key) {
    if (key === 'dist') return dist(r.plx);
    if (key === 'mass') return r.census ? (r.census.mass || 0) : 99;
    if (key === 'spirou') return (r.survey.SPIROU || {}).n_nights || 0;
    if (key === 'nirps') return (r.survey.NIRPS_HE || {}).n_nights || 0;
    if (key === 'datasets') return r.datasets.length;
    if (key === 'robust') { const v = best(r); return v === null ? Infinity : v; }
    if (key === 'state') return r.stage || '';
    return r[key];
  }
  function best(r) {
    const vals = r.datasets.filter((d) => d.kind === 'LBL' && d.stats && d.stats.robust !== null).map((d) => d.stats.robust);
    return vals.length ? Math.min(...vals) : null;
  }
  function drawTable() {
    const words = FILTER.toLowerCase().split(/\s+/).filter(Boolean);
    let list = rows.filter(SAMPLES[SAMPLE][1]).filter((r) => words.every((w) => [r.object, r.spt || '', r.stage || '', ...(r.census ? r.census.members : []),
      ...r.datasets.map((d) => d.label)].join(' ').toLowerCase().includes(w)));
    list = list.slice().sort((a, b) => {
      const x = value(a, SORT.key), y = value(b, SORT.key);
      const c = (typeof x === 'number' && typeof y === 'number') ? x - y : String(x || '').localeCompare(String(y || ''));
      return SORT.up ? c : -c;
    });
    count.textContent = `${list.length} objects`;
    const head = el('tr', {}, columns.map(([key, name]) => el('th', {
      class: SORT.key === key ? (SORT.up ? 'sorted up' : 'sorted') : null, text: name,
      onclick: () => { SORT = { key, up: SORT.key === key ? !SORT.up : true }; drawTable(); } })));
    const body = list.map((r) => {
      const s = r.survey.SPIROU || {}, n = r.survey.NIRPS_HE || {};
      const [word, cls] = STAGES[r.stage] || [r.stage || '', ''];
      const state = el('span', { class: `pill ${r.failed.length ? 'warn' : cls}`,
        text: r.failed.length ? `${word}, ${r.failed.length} failed` : (r.running.length ? `LBL ${r.running.length} going` : word) });
      const sets = r.datasets.map((d) => el('span', { class: `badge ${d.kind === 'LBL' ? 'lbl' : 'arch'}`,
        title: d.stats ? `${d.stats.n} points, ${d.stats.nights} nights, robust rms ${fmt(d.stats.robust, 2)} m/s` : (d.state || ''),
        text: d.label + (d.stats ? ` ${d.stats.nights}` : '') }));
      const go = r.has_page ? el('a', { href: `#/o/${encodeURIComponent(r.object)}`, text: r.object }) : el('span', { text: r.object });
      return el('tr', {}, el('td', {}, go), el('td', { text: r.spt || '' }), el('td', { class: 'num', text: fmt(r.teff, 0) }),
        el('td', { class: 'num', title: r.census ? r.census.members.join(' + ') : null,
          text: r.census ? (r.census.mass ? fmt(r.census.mass, 3) : 'BD') : '' }),
        el('td', { class: 'num', text: fmt(dist(r.plx), 1) }),
        el('td', { class: 'num', text: s.n_files ? `${s.n_files} / ${s.n_nights}` : '' }),
        el('td', { class: 'num', text: n.n_files ? `${n.n_files} / ${n.n_nights}` : '' }),
        el('td', {}, sets), el('td', { class: 'num', text: fmt(best(r), 2) }), el('td', {}, state));
    });
    wrap.replaceChildren(el('table', { class: 'data' }, el('thead', {}, head), el('tbody', {}, body)));
  }
  drawSamples();
  drawTable();
}

// ── one object ────────────────────────────────────────────────────────────
const OPTS = { per: 'night', flavour: 'pca2d', hidden: new Set(), period: null, indicator: null, indset: null };

function seriesOf(d, per, flavour) {
  const s = d.series || {};
  if (d.kind === 'archive') return s[`archive_${per}`];
  return s[`${flavour}_${per}`] || s[`delivered_${per}`];
}

function arrays(series, ycol = 'vrad', ecol = 'svrad') {
  const c = series.columns;
  const t = [], v = [], e = [];
  for (let i = 0; i < (c.rjd || []).length; i++) {
    const tt = c.rjd[i], vv = (c[ycol] || [])[i], ee = (c[ecol] || [])[i];
    if (tt === null || vv === null || vv === undefined) continue;
    t.push(tt); v.push(vv); e.push(ee === null || ee === undefined ? 0 : ee);
  }
  return { t, v, e };
}

function wmean(v, e) {
  let sw = 0, sv = 0;
  for (let i = 0; i < v.length; i++) { const w = e[i] > 0 ? 1 / (e[i] * e[i]) : 0; sw += w; sv += w * v[i]; }
  return sw > 0 ? sv / sw : v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
}

function rjdToDate(rjd) {
  return new Date((rjd + 2400000.5 - 2440587.5) * 86400000).toISOString().slice(0, 10);
}

async function showObject(name) {
  const view = $('view');
  view.replaceChildren(el('div', { class: 'loading', text: `${name}: decrypting...` }));
  let data = CACHE[name];
  if (!data) {
    try { data = await decryptJSON(`data/${encodeURIComponent(name)}.bin`); CACHE[name] = data; } catch (err) {
      view.replaceChildren(el('div', { class: 'card' }, el('p', { text: `${name}: no page yet (${err.message}).` }),
        el('a', { href: '#/', text: '← all objects' })));
      return;
    }
  }
  OPTS.hidden = new Set(); OPTS.period = null; OPTS.indicator = null; OPTS.indset = null;
  const star = data.star || {};
  const target = star.target || {};
  const survey = star.survey || {};
  const sets = data.datasets.filter((d) => d.series && Object.keys(d.series).length);
  const listed = star.census || {};
  const plx = target.plx || Object.values(survey).map((s) => s && s.plx).find(Boolean) || listed.plx;
  const nights = sets.reduce((n, d) => n + ((seriesOf(d, 'night', 'pca2d') || {}).stats || {}).nights || 0, 0);
  let first = Infinity, last = -Infinity;
  sets.forEach((d) => { const s = (seriesOf(d, 'night', 'pca2d') || {}).stats || {}; if (s.first) first = Math.min(first, s.first); if (s.last) last = Math.max(last, s.last); });
  const simbad = target.main || star.object;
  const tiles = el('div', { class: 'tiles' },
    tile('object', star.object, target.main && target.main !== star.object ? target.main : null),
    tile('spectral type', star.spt || target.sp_type), tile('Teff (APERO)', star.teff ? `${fmt(star.teff, 0)} K` : null),
    star.census ? tile('mass', listed.mass ? `${fmt(listed.mass, 3)} M☉` : 'brown dwarf', `${listed.members.join(' + ')} (Kirkpatrick et al. 2024)`) : null,
    tile('distance', plx ? `${fmt(dist(plx), 2)} pc` : null, plx ? `parallax ${fmt(plx, 2)} mas` : null),
    tile('datasets', sets.length, sets.map((d) => d.label).join(', ')),
    tile('nights (all)', nights, Number.isFinite(first) ? `${rjdToDate(first)} → ${rjdToDate(last)}` : null),
    tile('TIC', target.tic), tile('position', target.ra ? `${fmt(target.ra, 4)} ${fmt(target.dec, 4)}` : null, 'degrees, J2000'));

  const rvPlot = el('div', { class: 'plot', id: 'rv_plot' });
  const pgPlot = el('div', { class: 'plot short', id: 'pg_plot' });
  const foldPlot = el('div', { class: 'plot short', id: 'fold_plot' });
  const indPlot = el('div', { class: 'plot short', id: 'ind_plot' });
  const indRv = el('div', { class: 'plot short', id: 'ind_rv' });

  const toggle = (label, key, value) => el('button', { type: 'button', class: `button ${OPTS[key] === value ? 'on' : ''}`, text: label,
    onclick: () => { OPTS[key] = value; drawAll(); syncButtons(); } });
  const buttons = el('span', { class: 'row' });
  function syncButtons() {
    buttons.replaceChildren(toggle('per night', 'per', 'night'), toggle('per exposure', 'per', 'exposure'),
      el('span', { class: 'hint', text: '· our LBL:' }), toggle('after PCA2D', 'flavour', 'pca2d'), toggle('as delivered', 'flavour', 'delivered'));
  }
  syncButtons();
  const legend = el('span', { class: 'row' });

  const pgSelect = el('select', { onchange: () => drawPeriodogram() });
  pgSelect.append(el('option', { value: '__all', text: 'every dataset together (each less its mean)' }));
  sets.forEach((d, i) => pgSelect.append(el('option', { value: String(i), text: d.label })));
  const periodInput = el('input', { type: 'number', step: 'any', min: '0', placeholder: 'period (d)',
    onchange: (e) => { OPTS.period = Number(e.target.value) || null; drawFold(); } });

  const indSet = el('select', { onchange: () => { OPTS.indset = Number(indSet.value); fillIndicators(); drawIndicator(); } });
  sets.forEach((d, i) => indSet.append(el('option', { value: String(i), text: d.label })));
  const indCol = el('select', { onchange: () => { OPTS.indicator = indCol.value; drawIndicator(); } });

  const table = datasetsTable(data, star.object);
  const problems = data.datasets.filter((d) => d.state === 'failed' || !d.series || !Object.keys(d.series).length);

  view.replaceChildren(el('div', { class: 'grid' },
    card('s12', [el('a', { href: '#/', text: '← all objects' }), el('span', { text: star.object }),
      simbad ? el('a', { class: 'hint', href: `https://simbad.cds.unistra.fr/simbad/sim-id?Ident=${encodeURIComponent(simbad)}`, target: '_blank', text: 'SIMBAD' }) : null], tiles),
    card('s12', ['Radial velocities', el('span', { class: 'hint', text: 'each dataset less its weighted mean; click a name in the legend to hide it' }), buttons], rvPlot, legend),
    card('s6', ['Periodogram', pgSelect, el('span', { class: 'hint', text: 'GLS of the nightly velocities; dashed: 1 % and 0.1 % false alarm' })], pgPlot),
    card('s6', ['Folded', periodInput, el('span', { class: 'hint', text: 'at the period typed, else the highest peak' })], foldPlot),
    card('s6', ['Indicator against time', indSet, indCol], indPlot),
    card('s6', ['Indicator against velocity'], indRv),
    card('s12', ['Datasets', el('span', { class: 'hint', text: 'numbers of the nightly series (after PCA2D for our LBL when it ran); the tables are in the GitHub repository' })], table),
    problems.length ? card('s12', ['Not measured'], el('ul', {}, problems.map((d) => el('li', {},
      el('strong', { text: d.label + ': ' }), el('span', { class: 'why', text: d.why || d.state || 'no table' }))))) : null));

  function colourOf(i) { return COLOURS[i % COLOURS.length]; }

  function drawRV() {
    const traces = [];
    sets.forEach((d, i) => {
      const s = seriesOf(d, OPTS.per, OPTS.flavour);
      if (!s) return;
      const { t, v, e } = arrays(s);
      if (!t.length) return;
      const m = wmean(v, e);
      const flavour = d.kind === 'LBL' ? (s === (d.series[`pca2d_${OPTS.per}`]) ? ' (PCA2D)' : ' (delivered)') : '';
      traces.push({ x: t, y: v.map((x) => x - m), error_y: { type: 'data', array: e, visible: true, thickness: 1, width: 0, color: colourOf(i) },
        mode: 'markers', type: 'scattergl', name: d.label + flavour, marker: { size: 5, color: colourOf(i) },
        visible: OPTS.hidden.has(d.label) ? 'legendonly' : true,
        text: t.map(rjdToDate), hovertemplate: `${d.label}<br>%{text}<br>rjd %{x:.4f}<br>%{y:.2f} m/s<extra></extra>` });
    });
    Plotly.react(rvPlot, traces, layout({ xaxis: { title: { text: 'BJD - 2400000', font: { size: 10 } } },
      yaxis: { title: { text: 'velocity - mean (m/s)', font: { size: 10 } } } }), PLOT_CONFIG);
    rvPlot.removeAllListeners && rvPlot.removeAllListeners('plotly_legendclick');
    rvPlot.on('plotly_legendclick', (ev) => {
      const label = sets.filter((d) => seriesOf(d, OPTS.per, OPTS.flavour))[ev.curveNumber].label;
      if (OPTS.hidden.has(label)) OPTS.hidden.delete(label); else OPTS.hidden.add(label);
      drawFold();
      return true;
    });
  }

  function currentPeriodogram() {
    if (pgSelect.value === '__all') return data.together;
    const d = sets[Number(pgSelect.value)];
    const s = seriesOf(d, 'night', OPTS.flavour);
    return s && s.periodogram;
  }

  function drawPeriodogram() {
    const pg = currentPeriodogram();
    if (!pg) { Plotly.react(pgPlot, [], layout({ annotations: [{ text: 'too few nights', showarrow: false, xref: 'paper', yref: 'paper', x: 0.5, y: 0.5 }] }), PLOT_CONFIG); return; }
    const shapes = (pg.fap || []).map((y) => ({ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: y, y1: y, line: { dash: 'dash', width: 1, color: '#ffb454' } }));
    Plotly.react(pgPlot, [{ x: pg.period, y: pg.power, type: 'scatter', mode: 'lines', line: { width: 1, color: '#62c2ff' },
      hovertemplate: 'P %{x:.4f} d<br>power %{y:.3f}<extra></extra>' }],
    layout({ shapes, xaxis: { type: 'log', title: { text: 'period (d)', font: { size: 10 } } },
      yaxis: { title: { text: 'GLS power', font: { size: 10 } } },
      annotations: [{ text: `highest: ${fmt(pg.best, 3)} d`, showarrow: false, xref: 'paper', yref: 'paper', x: 1, y: 1, xanchor: 'right', yanchor: 'top', font: { size: 10 } }] }), PLOT_CONFIG);
    pgPlot.removeAllListeners && pgPlot.removeAllListeners('plotly_click');
    pgPlot.on('plotly_click', (ev) => { OPTS.period = ev.points[0].x; periodInput.value = fmt(OPTS.period, 5); drawFold(); });
    if (!OPTS.period) drawFold();
  }

  function drawFold() {
    const pg = currentPeriodogram();
    const period = OPTS.period || (pg && pg.best);
    if (!period) { Plotly.react(foldPlot, [], layout(), PLOT_CONFIG); return; }
    const traces = [];
    sets.forEach((d, i) => {
      if (OPTS.hidden.has(d.label)) return;
      const s = seriesOf(d, OPTS.per, OPTS.flavour);
      if (!s) return;
      const { t, v, e } = arrays(s);
      if (!t.length) return;
      const m = wmean(v, e);
      const phase = t.map((x) => ((x / period) % 1 + 1) % 1);
      traces.push({ x: phase, y: v.map((x) => x - m), error_y: { type: 'data', array: e, visible: true, thickness: 1, width: 0, color: colourOf(i) },
        mode: 'markers', type: 'scattergl', name: d.label, marker: { size: 5, color: colourOf(i) }, showlegend: false,
        hovertemplate: `${d.label}<br>phase %{x:.3f}<br>%{y:.2f} m/s<extra></extra>` });
    });
    Plotly.react(foldPlot, traces, layout({ xaxis: { range: [0, 1], title: { text: `phase at P = ${fmt(period, 5)} d`, font: { size: 10 } } },
      yaxis: { title: { text: 'velocity - mean (m/s)', font: { size: 10 } } } }), PLOT_CONFIG);
  }

  function fillIndicators() {
    const d = sets[OPTS.indset || 0];
    if (!d) return;
    const s = seriesOf(d, OPTS.per, OPTS.flavour) || {};
    const cols = Object.keys(s.columns || {}).filter((c) => !['rjd', 'vrad', 'svrad'].includes(c) && !/^s[A-Z]|^s(d2v|d3v|dW|fwhm|bis|contrast|rhk|halpha|dlw)$|^sig_|^svrad_/.test(c));
    indCol.replaceChildren(...cols.map((c) => el('option', { value: c, text: c })));
    if (!cols.includes(OPTS.indicator)) OPTS.indicator = cols[0] || null;
    indCol.value = OPTS.indicator || '';
  }

  function errorColumn(cols, name) {
    for (const c of [`s${name}`, `sig_${name}`, `s${name.replace(/^vrad/, 'vrad')}`, name.replace(/^vrad/, 'svrad')]) if (c in cols && c !== name) return c;
    return null;
  }

  function drawIndicator() {
    const d = sets[OPTS.indset || 0];
    const name = OPTS.indicator;
    if (!d || !name) { Plotly.react(indPlot, [], layout(), PLOT_CONFIG); Plotly.react(indRv, [], layout(), PLOT_CONFIG); return; }
    const s = seriesOf(d, OPTS.per, OPTS.flavour);
    const ecol = errorColumn(s.columns, name);
    const a = arrays(s, name, ecol || '__none');
    const rv = arrays(s);
    const colour = colourOf(OPTS.indset || 0);
    Plotly.react(indPlot, [{ x: a.t, y: a.v, error_y: { type: 'data', array: a.e, visible: !!ecol, thickness: 1, width: 0, color: colour },
      mode: 'markers', type: 'scattergl', marker: { size: 5, color: colour }, hovertemplate: `%{x:.4f}<br>${name} %{y:.4g}<extra></extra>` }],
    layout({ xaxis: { title: { text: 'BJD - 2400000', font: { size: 10 } } }, yaxis: { title: { text: name, font: { size: 10 } } } }), PLOT_CONFIG);
    const byT = new Map(rv.t.map((t, i) => [t, rv.v[i]]));
    const xs = [], ys = [];
    a.t.forEach((t, i) => { if (byT.has(t)) { xs.push(a.v[i]); ys.push(byT.get(t)); } });
    const m = ys.length ? ys.reduce((p, q) => p + q, 0) / ys.length : 0;
    Plotly.react(indRv, [{ x: xs, y: ys.map((y) => y - m), mode: 'markers', type: 'scattergl', marker: { size: 5, color: colour },
      hovertemplate: `${name} %{x:.4g}<br>%{y:.2f} m/s<extra></extra>` }],
    layout({ xaxis: { title: { text: name, font: { size: 10 } } }, yaxis: { title: { text: 'velocity - mean (m/s)', font: { size: 10 } } } }), PLOT_CONFIG);
  }

  function drawAll() { drawRV(); drawPeriodogram(); drawFold(); fillIndicators(); drawIndicator(); }
  if (!window.Plotly) await new Promise((ok) => window.addEventListener('load', ok, { once: true }));
  OPTS.indset = 0;
  drawAll();
}

function datasetsTable(data, obj) {
  const head = el('tr', {}, ['dataset', 'kind', 'points', 'nights', 'from', 'to', 'rms', 'robust rms', 'median error', 'report', 'tables'].map((h) => el('th', { text: h })));
  const rows = data.datasets.map((d) => {
    const s = (seriesOf(d, 'night', 'pca2d') || {}).stats || {};
    const kind = d.kind === 'archive' ? 'archive velocities' : (d.series && d.series.pca2d_night ? 'LBL, PCA2D' : 'LBL');
    const report = d.report ? el('button', { type: 'button', class: 'button', text: 'PDF', onclick: () => openReport(d.report) }) : '';
    const repo = d.repo_dir ? el('a', { href: `https://github.com/eartigau/gaucho/tree/main/${d.repo_dir}`, target: '_blank', text: 'GitHub' })
      : (d.kind === 'archive' ? el('a', { href: `https://github.com/eartigau/gaucho/tree/main/targets/${encodeURIComponent(obj)}/archives`, target: '_blank', text: 'GitHub' }) : '');
    return el('tr', {}, el('td', { text: d.label }), el('td', { text: kind }), el('td', { class: 'num', text: s.n || '' }),
      el('td', { class: 'num', text: s.nights || '' }), el('td', { class: 'mono', text: s.first ? rjdToDate(s.first) : '' }),
      el('td', { class: 'mono', text: s.last ? rjdToDate(s.last) : '' }), el('td', { class: 'num', text: fmt(s.rms, 2) }),
      el('td', { class: 'num', text: fmt(s.robust, 2) }), el('td', { class: 'num', text: fmt(s.median_err, 2) }),
      el('td', {}, report), el('td', {}, repo));
  });
  return el('div', { class: 'table-wrap' }, el('table', { class: 'data' }, el('thead', {}, head), el('tbody', {}, rows)));
}

async function openReport(name) {
  const tab = window.open('', '_blank');
  if (tab) tab.document.write('<p style="font-family:sans-serif">Decrypting the report...</p>');
  try {
    const buffer = await decrypt(`data/${encodeURIComponent(name)}`);
    const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
    if (tab) tab.location.href = url; else window.location.href = url;
  } catch (err) {
    if (tab) tab.document.body.textContent = `Could not open the report: ${err.message}`;
  }
}

start();
