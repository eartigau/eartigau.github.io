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
const sig = (x, n = 3) => {
  if (x === null || x === undefined || Number.isNaN(x)) return '';
  const v = Number(x);
  return (v !== 0 && (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3)) ? v.toExponential(n - 1) : String(Number(v.toPrecision(n)));
};
const SAYS = { companion: ['companion', 'good'], 'no companion': ['no companion', ''], undecided: ['undecided', ''],
  'not converged': ['not converged', 'warn'] };
function verdictPill(says, samples) {
  const [word, cls] = SAYS[says] || [says, ''];
  return el('span', { class: `pill ${cls}`, title: samples ? `kima, ${samples} samples a seed` : null, text: word });
}
// a planet published, in a word: its name's end and its period
function planetBadge(p) {
  return el('span', { class: 'badge planet', title: `${p.name}: P ${sig(p.period, 6)} d${p.k ? `, K ${sig(p.k)} m/s` : ''}${p.transits ? ', transits' : ''}; ${p.reference || p.source}${p.status === 'confirmed' ? '' : `; ${p.status}`}`,
    text: `${p.name.split(' ').pop()} ${sig(p.period, 3)} d${p.status === 'confirmed' ? '' : ' ?'}` });
}
// the two one-day aliases of a period (sidereal day)
const dayAliases = (p) => [1 / Math.abs(1 / p - 1.00273791), 1 / (1 / p + 1.00273791)];
function planetsCard(row, fold) {
  const asked = INDEX.planets_asked;
  const planets = row.planets || [];
  const title = ['Published planets', el('span', { class: 'hint', text: `NASA Exoplanet Archive and exoplanet.eu${asked ? `, asked ${asked}` : ': not asked yet'}; as published, whatever our own results say` })];
  if (!planets.length) return card('s12', title, el('p', { class: 'hint', text: asked ? 'None published.' : 'Not known yet.' }));
  const head = el('tr', {}, ['planet', 'period (d)', 'K (m/s)', 'e', 'mass (M⊕)', 'transits', 'one-day aliases of the period (d)', 'published', 'status', ''].map((h) => el('th', { text: h })));
  const body = planets.map((p) => el('tr', {}, el('td', {}, el('strong', { text: p.name })), el('td', { class: 'num', text: p.period ? `${sig(p.period, 7)}${p.period_err ? ` ± ${sig(p.period_err, 2)}` : ''}` : '' }),
    el('td', { class: 'num', text: sig(p.k) }), el('td', { class: 'num', text: sig(p.e, 2) }),
    el('td', { class: 'num', text: p.mass_mjup ? `${sig(p.mass_mjup * INDEX.mearth_per_mjup)}${/sin/i.test(p.mass_is || '') ? ' (m sin i)' : ''}` : '' }), el('td', { text: p.transits ? 'yes' : 'no' }),
    el('td', { class: 'mono', text: p.period ? dayAliases(p.period).map((a) => sig(a, 4)).join(', ') : '' }),
    el('td', {}, p.url ? el('a', { href: p.url, target: '_blank', text: p.reference || `${p.source} (${p.year})` }) : (p.reference || p.source)),
    el('td', {}, el('span', { class: `pill ${p.status === 'confirmed' ? 'good' : 'warn'}`, text: p.status })),
    el('td', {}, p.period && fold ? el('button', { type: 'button', class: 'button', text: 'fold', onclick: () => fold(p.period) }) : '')));
  return card('s12', title, el('div', { class: 'table-wrap' }, el('table', { class: 'data' }, el('thead', {}, head), el('tbody', {}, body))));
}
function analysisCard(a) {
  return card('s12', [a.title, el('span', { class: 'hint', text: a.date }), a.figure ? el('button', { type: 'button', class: 'button', text: 'figure PDF', onclick: () => openReport(a.figure) }) : null,
    el('a', { class: 'hint', href: `https://github.com/eartigau/gaucho/tree/main/analyses/${encodeURIComponent(a.folder)}`, target: '_blank', text: 'GitHub' })],
  el('ul', { class: 'notes' }, (a.text || []).map((line) => el('li', {}, el('span', { text: line })))));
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
    tile('with published planets', rows.filter((r) => (r.planets || []).length).length, `${rows.reduce((n, r) => n + (r.planets || []).length, 0)} planets, asked ${INDEX.planets_asked || 'not yet'}`),
    tile('with Gaia DR4', rows.filter((r) => r.joint && r.joint.m95).length, 'joint limits and kima'),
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
    ['planets', 'published planets'], ['robust', 'best robust rms'], ['m95', 'limit at 100 d (M⊕)'], ['kima', 'kima'], ['state', 'state']];
  function value(r, key) {
    if (key === 'dist') return dist(r.plx);
    if (key === 'mass') return r.census ? (r.census.mass || 0) : 99;
    if (key === 'spirou') return (r.survey.SPIROU || {}).n_nights || 0;
    if (key === 'nirps') return (r.survey.NIRPS_HE || {}).n_nights || 0;
    if (key === 'datasets') return r.datasets.length;
    if (key === 'robust') { const v = best(r); return v === null ? Infinity : v; }
    if (key === 'state') return r.stage || '';
    if (key === 'planets') return -(r.planets || []).length;
    if (key === 'm95') return r.joint && r.joint.m95 ? r.joint.m95 : Infinity;
    if (key === 'kima') return (r.joint && r.joint.says) || '~';
    return r[key];
  }
  function best(r) {
    const vals = r.datasets.filter((d) => d.kind === 'LBL' && d.stats && d.stats.robust !== null).map((d) => d.stats.robust);
    return vals.length ? Math.min(...vals) : null;
  }
  function drawTable() {
    const words = FILTER.toLowerCase().split(/\s+/).filter(Boolean);
    let list = rows.filter(SAMPLES[SAMPLE][1]).filter((r) => words.every((w) => [r.object, r.spt || '', r.stage || '', (r.joint || {}).says || '', (r.planets || []).length ? 'planet published' : '', ...(r.planets || []).map((p) => p.name), ...(r.census ? r.census.members : []),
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
        el('td', {}, sets), el('td', {}, (r.planets || []).map(planetBadge)), el('td', { class: 'num', text: fmt(best(r), 2) }),
        el('td', { class: 'num', title: 'joint 95 % limit on a companion\'s mass, our velocities with Gaia DR4', text: r.joint && r.joint.m95 ? sig(r.joint.m95) : '' }),
        el('td', {}, r.joint && r.joint.says ? verdictPill(r.joint.says, r.joint.samples) : ''), el('td', {}, state));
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
  const row = INDEX.objects.find((r) => r.object === name) || {};
  const tiles = el('div', { class: 'tiles' },
    tile('object', star.object, target.main && target.main !== star.object ? target.main : null),
    tile('spectral type', star.spt || target.sp_type), tile('Teff (APERO)', star.teff ? `${fmt(star.teff, 0)} K` : null),
    star.census ? tile('mass', listed.mass ? `${fmt(listed.mass, 3)} M☉` : 'brown dwarf', `${listed.members.join(' + ')} (Kirkpatrick et al. 2024)`) : null,
    tile('distance', plx ? `${fmt(dist(plx), 2)} pc` : null, plx ? `parallax ${fmt(plx, 2)} mas` : null),
    tile('published planets', (row.planets || []).length || 'none', (row.planets || []).map((p) => `${p.name.split(' ').pop()} ${sig(p.period, 3)} d`).join(', ')),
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
    planetsCard(row, (p) => { OPTS.period = p; periodInput.value = sig(p, 7); drawFold(); foldPlot.scrollIntoView({ behavior: 'smooth', block: 'center' }); }),
    ...(row.analyses || []).map(analysisCard),
    card('s12', ['Radial velocities', el('span', { class: 'hint', text: 'each dataset less its weighted mean; click a name in the legend to hide it' }), buttons], rvPlot, legend),
    card('s6', ['Periodogram', pgSelect, el('span', { class: 'hint', text: `GLS of the nightly velocities; dashed: 1 % and 0.1 % false alarm${(row.planets || []).length ? '; vertical: the published periods, dotted: their one-day aliases' : ''}` })], pgPlot),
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
    const names = [];
    const published = (row.planets || []).filter((p) => p.period);
    const inside = (p) => p >= pg.period[0] && p <= pg.period[pg.period.length - 1];
    for (const p of published) {
      const at = (x, dash, colour) => shapes.push({ type: 'line', yref: 'paper', x0: x, x1: x, y0: 0, y1: 1, line: { dash, width: 1, color: colour } });
      if (inside(p.period)) {
        at(p.period, 'solid', 'rgba(232,238,248,0.7)');
        names.push({ text: p.name.split(' ').pop(), showarrow: false, x: Math.log10(p.period), y: 1, yref: 'paper', xanchor: 'left', yanchor: 'top', font: { size: 10 } });
      }
      // with many planets the aliases would fill the plot
      if (published.length <= 3) dayAliases(p.period).filter(inside).forEach((x) => at(x, 'dot', 'rgba(232,238,248,0.45)'));
    }
    Plotly.react(pgPlot, [{ x: pg.period, y: pg.power, type: 'scatter', mode: 'lines', line: { width: 1, color: '#62c2ff' },
      hovertemplate: 'P %{x:.4f} d<br>power %{y:.3f}<extra></extra>' }],
    layout({ shapes, xaxis: { type: 'log', title: { text: 'period (d)', font: { size: 10 } } },
      yaxis: { title: { text: 'GLS power', font: { size: 10 } } },
      annotations: [...names, { text: `highest: ${fmt(pg.best, 3)} d`, showarrow: false, xref: 'paper', yref: 'paper', x: 1, y: 1, xanchor: 'right', yanchor: 'top', font: { size: 10 } }] }), PLOT_CONFIG);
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
  await showJoint(name, data, view.firstElementChild, (label) => {
    const i = sets.findIndex((d) => d.label === label);
    return i < 0 ? null : colourOf(i);
  });
}

// ── the velocities with Gaia DR4 ──────────────────────────────────────────
// the three limits (validated for colour-blind readers on this dark surface);
//   the orbits are told apart by their shape, in the text's own colour
const LIMITS = { joint: ['#3987e5', 'joint'], astrometry: ['#c98500', 'Gaia alone'], velocities: ['#d55181', 'velocities alone'] };
const INK = '#e8eef8';

async function showJoint(name, star, grid, colourOf) {
  const row = INDEX.objects.find((r) => r.object === name) || {};
  if (!row.joint) return;
  let J = CACHE[`${name}.joint`];
  if (!J) {
    try { J = await decryptJSON(`data/${encodeURIComponent(name)}.joint.bin`); CACHE[`${name}.joint`] = J; } catch (err) { return; }
  }
  if (!grid.isConnected) return;
  if (J.why) {
    grid.append(card('s12', 'With Gaia DR4', el('p', { class: 'hint', text: `No joint analysis: ${J.why}.` })));
    return;
  }
  const earth = J.mearth_per_mjup;
  const mass = (mj) => (mj === null || mj === undefined ? null : mj * earth);
  const acc = J.acceleration;
  const tiles = el('div', { class: 'tiles' },
    tile('Gaia transits', J.transits, `over ${fmt(J.baseline_d, 0)} d`),
    tile('parallax', `${fmt(J.parallax.value, 3)} mas`, `± ${fmt(J.parallax.error, 3)}, from the epochs`),
    tile('Gaia jitter', `${fmt(J.jitter_mas, 3)} mas`, 'per transit'),
    tile('RUWE', J.ruwe ? fmt(J.ruwe, 2) : null, 'Gaia DR4'),
    tile('host mass used', `${fmt(J.host_msun, 3)} M☉`, 'from its colour and magnitude'),
    acc ? tile('acceleration', `${fmt(acc.total, 3)} mas/yr²`, `± ${fmt(acc.total_error, 3)} (${fmt(acc.sigma, 1)} σ)`) : null,
    ...Object.entries(J.jitters).map(([inst, j]) => tile(`jitter, ${inst}`, `${fmt(j, 2)} m/s`)));
  const pdfs = Object.entries(J.pdfs || {}).map(([what, file]) => el('button', { type: 'button', class: 'button', text: `${what} PDF`, onclick: () => openReport(file) }));
  const stale = row.published && J.made < row.published;
  const notes = el('ul', { class: 'notes' }, J.notes.map((n) => el('li', { class: n.kind },
    el('span', { class: `pill ${{ agree: 'good', differ: 'warn', care: '' }[n.kind]}`, text: { agree: 'agree', differ: 'differ', care: 'note' }[n.kind] }),
    el('span', { text: n.text }))));
  const limitPlot = el('div', { class: 'plot' });
  const gaiaPlot = el('div', { class: 'plot short' });
  const kimaPlot = el('div', { class: 'plot short' });
  const limitTable = el('div', { class: 'table-wrap', hidden: true }, limitsTable(J, earth));
  const flip = el('button', { type: 'button', class: 'button', text: 'table', onclick: () => {
    limitTable.hidden = !limitTable.hidden; limitPlot.hidden = !limitPlot.hidden; flip.textContent = limitTable.hidden ? 'table' : 'plot'; } });
  grid.append(
    card('s12', ['With Gaia DR4', el('span', { class: 'hint', text: `our velocities with the epoch astrometry of Gaia DR4, as gaia-gui does it; made ${J.made.slice(0, 16).replace('T', ' ')}` }),
      stale ? el('span', { class: 'pill warn', text: 'velocities measured again since: being redone' }) : null, ...pdfs,
      el('a', { class: 'hint', href: `https://github.com/eartigau/gaucho/tree/main/joint/${encodeURIComponent(name)}`, target: '_blank', text: 'GitHub' })], tiles),
    card('s12', ['Every result', el('span', { class: 'hint', text: `each analysis as it came out, none chosen over another; they can disagree${J.kima.length ? `. kima: 0 or 1 companion, periods ${sig(J.kima[0].periods[0])} to ${sig(J.kima[0].periods[1])} d, 4 seeds` : ''}` })], notes, resultsTable(J, mass)),
    card('s12', ['Companion mass limits', el('span', { class: 'hint', text: '95 %: a companion above a line would have been seen; dotted: 99.73 % joint; beyond the MCMC, the bound of Gaia\'s acceleration' }), flip], limitPlot, limitTable),
    card('s6', ['Gaia\'s periodogram', el('span', { class: 'hint', text: `astrometry alone; highest ${sig(J.peak.period, 4)} d, false alarm ${sig(J.peak.fap, 2)}; dashed: 1 % and 0.1 %` })], gaiaPlot),
    J.fold ? card('s6', ['kima\'s orbit, folded', el('span', { class: 'hint', text: `the most likely sample at ${sig(J.fold.period, 5)} d, ${J.fold.samples} samples a seed` }),
      verdictPill(J.kima[J.kima.length - 1].says)], kimaPlot) : null);
  drawLimits(limitPlot, J, mass);
  const levels = Object.values(J.peak.levels || {});
  Plotly.react(gaiaPlot, [{ x: J.periodogram.period, y: J.periodogram.power, type: 'scatter', mode: 'lines', line: { width: 1, color: LIMITS.astrometry[0] },
    hovertemplate: 'P %{x:.4~g} d<br>Δχ² %{y:.1f}<extra></extra>' }],
  layout({ shapes: levels.map((y) => ({ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: y, y1: y, line: { dash: 'dash', width: 1, color: 'rgba(232,238,248,0.45)' } })),
    xaxis: { type: 'log', title: { text: 'period (d)', font: { size: 10 } } }, yaxis: { title: { text: 'Δχ² of an orbit', font: { size: 10 } }, rangemode: 'tozero' } }), PLOT_CONFIG);
  if (J.fold) {
    const F = J.fold;
    // the instruments are numbered from 1; each keeps the colour it has above
    const first = Math.min(...F.obs);
    const traces = F.instruments.map((inst, k) => {
      const at = F.obs.map((o, i) => (o - first === k ? i : -1)).filter((i) => i >= 0);
      const colour = colourOf(inst) || COLOURS[k % COLOURS.length];
      return { x: at.map((i) => F.phase[i]), y: at.map((i) => F.y[i]), error_y: { type: 'data', array: at.map((i) => F.err[i]), thickness: 1, width: 0, color: colour },
        mode: 'markers', type: 'scattergl', name: inst, marker: { size: 5, color: colour }, hovertemplate: `${inst}<br>phase %{x:.3f}<br>%{y:.2f} m/s<extra></extra>` };
    });
    traces.push({ x: F.curve.map((_, i) => i / (F.curve.length - 1)), y: F.curve, mode: 'lines', type: 'scatter', name: 'kima', line: { width: 2, color: INK }, hoverinfo: 'skip' });
    Plotly.react(kimaPlot, traces, layout({ xaxis: { range: [0, 1], title: { text: `phase at P = ${sig(F.period, 5)} d`, font: { size: 10 } } },
      yaxis: { title: { text: 'velocity (m/s)', font: { size: 10 } } } }), PLOT_CONFIG);
  }
}

function steps(bins, key, mass) {
  const x = [], y = [];
  bins.forEach((b) => { if (b[key] !== null && b[key] !== undefined && !b.open) { x.push(b.pmin, b.pmax); y.push(mass(b[key]), mass(b[key])); } });
  return { x, y };
}

function drawLimits(node, J, mass) {
  const traces = [];
  const line = (bins, key, colour, title, more = {}) => {
    const { x, y } = steps(bins, key, mass);
    if (!x.length) return;
    traces.push({ x, y, mode: 'lines', type: 'scatter', name: title, line: Object.assign({ width: 2, color: colour }, more.line || {}), showlegend: more.legend !== false,
      hovertemplate: `${title}<br>%{x:.3~g} d: < %{y:.3~g} M⊕<extra></extra>` });
  };
  for (const key of ['velocities', 'astrometry', 'joint']) line(J.limits[key], 'm95', LIMITS[key][0], LIMITS[key][1]);
  line(J.limits.joint, 'm99', LIMITS.joint[0], 'joint, 99.73 %', { line: { width: 1, dash: 'dot' } });
  line(J.limits.acceleration, 'm95', LIMITS.astrometry[0], 'Gaia\'s acceleration', { line: { width: 2, dash: 'dash' } });
  const marks = (list, title, symbol, label) => {
    const good = list.filter((o) => o.p && o.m);
    if (!good.length) return;
    traces.push({ x: good.map((o) => o.p), y: good.map((o) => mass(o.m)), mode: label ? 'markers+text' : 'markers', type: 'scatter', name: title,
      text: good.map((o) => o.name), textposition: 'bottom center', textfont: { size: 10, color: INK },
      marker: { size: 10, symbol, color: good.map((o) => (o.faint ? 'rgba(232,238,248,0.45)' : INK)), line: { width: 2, color: good.map((o) => (o.faint ? 'rgba(232,238,248,0.45)' : INK)) } },
      error_x: { type: 'data', symmetric: false, array: good.map((o) => o.hi || 0), arrayminus: good.map((o) => o.lo || 0), thickness: 1, width: 0, color: 'rgba(232,238,248,0.45)' },
      hovertemplate: '%{text}<br>%{x:.5~g} d, %{y:.3~g} M⊕<extra></extra>' });
  };
  marks((J.planets || []).map((p) => ({ p: p.period, m: p.mass_mjup, name: p.name })), 'published', 'diamond', true);
  const el0 = J.orbit.elements || {};
  if (el0.Mc) marks([{ p: J.orbit.period, m: el0.Mc.best, name: 'Gaia\'s orbit alone' }], 'Gaia\'s orbit', 'square-open', false);
  J.kima.forEach((run, r) => marks(run.seeds.filter((s) => s.companion).map((s) => ({ p: s.companion.P[0], lo: s.companion.P[1], hi: s.companion.P[2], m: s.mass_mjup,
    faint: !run.converged, name: `kima, ${run.samples} samples, seed ${s.seed}${run.converged ? '' : ' (not converged)'}` })),
  `kima, ${run.samples} samples`, r ? 'triangle-up-open' : 'circle-open', false));
  const shapes = [], annotations = [];
  // the masses of the periods shown (the acceleration's go on to 1e6 d)
  const ys = traces.flatMap((t) => t.y.filter((v, i) => v > 0 && t.x[i] <= 1e5));
  const top = Math.max(...ys);
  const low = Math.min(...ys);
  for (const [m, word] of [[1, '1 M⊕'], [13 * J.mearth_per_mjup, '13 M♃']]) {
    if (m > top || m < low) continue;
    shapes.push({ type: 'line', xref: 'paper', x0: 0, x1: 1, y0: m, y1: m, line: { width: 1, color: 'rgba(232,238,248,0.25)' } });
    annotations.push({ xref: 'paper', x: 1, xanchor: 'right', y: Math.log10(m), yanchor: 'bottom', text: word, showarrow: false, font: { size: 10, color: '#a8b4ca' } });
  }
  Plotly.react(node, traces, layout({ shapes, annotations, hovermode: 'closest',
    xaxis: { type: 'log', range: [0, 5], title: { text: 'period (d)', font: { size: 10 } } },
    yaxis: { type: 'log', range: [Math.log10(low) - 0.35, Math.log10(top) + 0.1], title: { text: 'companion mass (M⊕)', font: { size: 10 } } } }), PLOT_CONFIG);
}

function limitsTable(J, earth) {
  const at = (bins, p) => { const b = bins.find((o) => o.pmin <= p && p < o.pmax); return b && b.m95 !== null ? sig(b.m95 * earth) : ''; };
  const head = el('tr', {}, ['period (d)', 'joint 95 %', 'joint 99.73 %', 'Gaia alone', 'velocities alone', ''].map((h) => el('th', { text: h })));
  const rows = J.limits.joint.map((b) => { const mid = Math.sqrt(b.pmin * b.pmax); return el('tr', {},
    el('td', { class: 'mono', text: `${sig(b.pmin)} to ${sig(b.pmax)}` }), el('td', { class: 'num', text: sig(b.m95 * earth) }), el('td', { class: 'num', text: sig(b.m99 * earth) }),
    el('td', { class: 'num', text: at(J.limits.astrometry, mid) }), el('td', { class: 'num', text: at(J.limits.velocities, mid) }),
    el('td', {}, b.signal ? el('span', { class: 'pill warn', text: 'away from zero' }) : '')); });
  return el('table', { class: 'data' }, el('thead', {}, head), el('tbody', {}, rows));
}

function resultsTable(J, mass) {
  const pm = (v) => (v ? `${sig(v[0], 4)} (−${sig(v[1], 2)} +${sig(v[2], 2)})` : '');
  const rows = [];
  const add = (what, data, p, k, e, m, strength, reading) => rows.push(el('tr', {}, el('td', { text: what }), el('td', { text: data }), el('td', { class: 'num', text: p || '' }),
    el('td', { class: 'num', text: k || '' }), el('td', { class: 'num', text: e || '' }), el('td', { class: 'num', text: m || '' }), el('td', { class: 'mono', text: strength || '' }),
    el('td', {}, reading || '')));
  const word = (text, cls = '') => el('span', { class: `pill ${cls}`, text });
  for (const p of J.planets || []) {
    add(p.name, `published ${p.year}`, sig(p.period, 6), sig(p.k), sig(p.e, 2), `${sig(mass(p.mass_mjup))}${/sin/i.test(p.mass_is || '') ? ' (m sin i)' : ''}`,
      p.transits ? 'transits' : '', el('span', { class: 'hint', text: 'NASA Exoplanet Archive, composite parameters' }));
  }
  add('highest peak', 'Gaia alone', sig(J.peak.period, 5), '', '', '', `false alarm ${sig(J.peak.fap, 2)}`, word(J.peak.fap < 0.01 ? 'significant' : 'nothing', J.peak.fap < 0.01 ? 'good' : ''));
  const o = J.orbit.elements;
  if (o) {
    const r = (x) => (x ? `${sig(x.best, 4)} (${sig(x.lo, 4)} to ${sig(x.hi, 4)})` : '');
    add('orbit at that peak', 'Gaia alone', r(o.P), '', r(o.e), o.Mc ? `${sig(mass(o.Mc.best))} (${sig(mass(o.Mc.lo))} to ${sig(mass(o.Mc.hi))})` : '', o.i ? `i ${sig(o.i.best)}°` : '', '');
  } else add('orbit at that peak', 'Gaia alone', '', '', '', '', '', el('span', { class: 'hint', text: J.orbit.said }));
  if (J.acceleration) {
    const a = J.acceleration;
    add('acceleration', 'Gaia alone', '', '', '', '', `${sig(a.total)} ± ${sig(a.total_error, 2)} mas/yr²`, word(a.sigma >= 3 ? `${fmt(a.sigma, 1)} σ` : `none, ${fmt(a.sigma, 1)} σ`, a.sigma >= 3 ? 'good' : ''));
  }
  const v = J.velocities;
  add('highest peak', 'velocities alone', sig(v.period, 5), '', '', '', v.fap === null || v.fap === undefined ? '' : `false alarm ${sig(v.fap, 2)}`,
    v.period ? word(v.fap < 0.01 ? 'significant' : 'nothing', v.fap < 0.01 ? 'good' : '') : el('span', { class: 'hint', text: 'too few nights' }));
  for (const b of J.limits.joint.filter((q) => q.signal)) {
    add('limits away from zero', 'joint', `${sig(b.pmin)} to ${sig(b.pmax)}`, '', '', `< ${sig(mass(b.m95))}`, '95 % limit of that bin', word('a signal, or activity'));
  }
  for (const run of J.kima) {
    for (const s of run.seeds) {
      const c = s.companion || {};
      // fewer than 300 effective samples: nothing to read in that seed
      const said = s.ess < 300 ? 'too few samples' : `Bayes factor ${s.factor ? sig(s.factor) : `> ${s.ess}`}`;
      add(`kima, ${run.samples} samples, seed ${s.seed}`, 'joint', pm(c.P), pm(c.K), c.e ? sig(c.e[0], 2) : '', s.mass_mjup ? sig(mass(s.mass_mjup)) : '',
        `ln Z ${fmt(s.evidence, 1)}, ${said}, ESS ${s.ess}`, s.seed === run.best ? el('span', { class: 'row' }, word('best seed'), verdictPill(run.says, run.samples)) : '');
    }
  }
  const head = el('tr', {}, ['result', 'from', 'period (d)', 'K (m/s)', 'e', 'mass (M⊕)', 'strength', 'reading'].map((h) => el('th', { text: h })));
  const used = el('p', { class: 'hint', text: `velocities used: ${v.sets.filter((q) => q.nights).map((q) => `${q.name} ${q.nights} nights`).join(', ')}`
    + (v.sets.some((q) => !q.nights) ? `; left out (the same spectra, or too few): ${v.sets.filter((q) => !q.nights).map((q) => q.name).join(', ')}` : '') });
  return el('div', {}, el('div', { class: 'table-wrap' }, el('table', { class: 'data' }, el('thead', {}, head), el('tbody', {}, rows))), used);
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
