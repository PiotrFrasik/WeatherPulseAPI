/* WeatherPulse frontend. Plain JavaScript, no build step.
   Every number on screen comes from the Django API (see config.js); this file only fetches,
   formats and draws. Endpoints used:
     GET /stats/?station=&hours=                    aggregates + last_sync
     GET /latest/?hours=                            newest measurement of every station measured within <hours>
     GET /stations/?search=&ordering=&limit=&offset= paginated station list
     GET /stations/<code>/                          station + latest measurement
     GET /stations/<code>/measurements/?hours=&ordering=  measurement history */
(() => {
  'use strict';

  const CFG = Object.assign({ apiBase: 'api/weather', docsUrl: '', freshHours: 3, watched: [] }, window.WEATHERPULSE_CONFIG || {});
  const PAGE_SIZE = 50;       // station table page
  const MAX_LIMIT = 100;      // backend LimitOffsetPagination.max_limit
  const HOUR = 3600e3;

  /* ---------- API client ---------- */
  class ApiError extends Error {
    constructor(status, message) { super(message || `HTTP ${status}`); this.status = status; }
  }
  async function request(path, params = {}) {
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v != null && v !== ''));
    const query = new URLSearchParams(clean).toString();
    const url = `${CFG.apiBase.replace(/\/+$/, '')}/${path}${query ? `?${query}` : ''}`;
    let res;
    try { res = await fetch(url, { headers: { Accept: 'application/json' } }); }
    catch { throw new ApiError(0, 'network'); }
    if (!res.ok) throw new ApiError(res.status, res.statusText);
    return res.json();
  }
  const api = {
    stats: (params = {}) => request('stats/', params),
    latest: (params = {}) => request('latest/', params),
    stations: (params = {}) => request('stations/', params),
    station: code => request(`stations/${encodeURIComponent(code)}/`),
    measurements: (code, params = {}) => request(`stations/${encodeURIComponent(code)}/measurements/`, params),
  };

  /* ---------- Formatting (presentation only) ---------- */
  const TZ = 'Europe/Warsaw';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const signed = (v, d = 1) => { const r = Number(Number(v).toFixed(d)); return (r < 0 ? '−' : '') + Math.abs(r).toFixed(d); };
  const fmtTemp = v => (v == null ? '—' : `${signed(v)}°C`);
  const fmtDeg = v => (v == null ? '—' : `${signed(v)}°`);
  const fmtWind = v => (v == null ? '—' : `${signed(v, Number.isInteger(v) ? 0 : 1)} m/s`);
  const fmtPct = (v, d = 0) => (v == null ? '—' : `${signed(v, d)}%`);
  const fmtRain = v => (v == null ? '—' : `${signed(v)} mm`);
  const fmtCoord = (v, pos, neg) => (v == null ? '—' : `${Math.abs(v).toFixed(3)}° ${v >= 0 ? pos : neg}`);
  const dtf = opts => new Intl.DateTimeFormat('pl-PL', { timeZone: TZ, ...opts });
  const fmtTime = t => dtf({ hour: '2-digit', minute: '2-digit' }).format(new Date(t));
  const fmtDate = t => dtf({ day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(t));
  const fmtDay = t => dtf({ day: '2-digit', month: '2-digit' }).format(new Date(t));
  const fmtDateTime = t => `${fmtDate(t)}, ${fmtTime(t)}`;
  const fmtShort = t => `${fmtDay(t)} ${fmtTime(t)}`;
  const weekday = t => { const s = dtf({ weekday: 'long' }).format(new Date(t)); return s.charAt(0).toUpperCase() + s.slice(1); };
  const plural = (n, one, few, many) => (n === 1 ? one : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? few : many);
  const icon = name => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const tempCls = v => (v != null && v < 0 ? ' frost' : '');
  const rangeLabel = h => (h >= 168 ? '7 dni' : `${h} h`);
  const ts = iso => (iso ? Date.parse(iso) : null);
  // IMGW sends names in capitals ("KRAKÓW-BALICE"); show them in title case, keep short acronyms ("UJ").
  const SMALL_WORDS = new Set(['na', 'nad', 'pod', 'w', 'we', 'z', 'ze', 'i', 'k', 'o', 'do', 'od', 'po', 'przy']);
  function displayName(raw) {
    if (!raw) return '';
    return String(raw).split(/(\s+|-)/).map((tok, i) => {
      if (!tok || /^\s+$|^-$/.test(tok)) return tok;
      const low = tok.toLocaleLowerCase('pl-PL');
      if (i > 0 && SMALL_WORDS.has(low)) return low;
      if (tok.length <= 2 && /^\p{Lu}+$/u.test(tok) && !SMALL_WORDS.has(low)) return tok;
      return low.replace(/\p{L}/u, c => c.toLocaleUpperCase('pl-PL'));
    }).join('');
  }
  // Warsaw UTC offset at a given time (for tick alignment on the chart).
  function tzOffset(t) {
    const d = new Date(t);
    return Date.parse(d.toLocaleString('en-US', { timeZone: TZ })) - Date.parse(d.toLocaleString('en-US', { timeZone: 'UTC' }));
  }

  /* ---------- State + router ---------- */
  const state = {
    allStations: null, fresh: null, query: '', ordering: 'name', rows: [], rowsCount: 0, listSeq: 0,
    range: 24, historyDesc: true, showAllHistory: false,
    active: undefined, chartObserver: null, renderSeq: 0,
  };
  const view = document.getElementById('view');
  document.querySelectorAll('[data-docs]').forEach(a => {
    if (CFG.docsUrl) { a.href = CFG.docsUrl; a.hidden = false; }
  });

  function setSync(iso) {
    const el = document.getElementById('sync-last');
    const dot = document.getElementById('sync-dot');
    if (!el) return;
    el.textContent = iso ? fmtShort(iso) : '—';
    // Celery syncs every 30 min; older than 2 h means the schedule is not running.
    dot.classList.toggle('is-stale', !iso || Date.now() - ts(iso) > 2 * HOUR);
    dot.title = iso ? `Ostatnia synchronizacja: ${fmtDateTime(iso)}` : 'Brak synchronizacji';
  }
  // Stations with a measurement in the last CFG.freshHours, keyed by code (GET /latest/?hours=).
  // One call serves every view; it is kept for 5 minutes or until "Odśwież".
  async function freshLatest() {
    if (state.fresh && Date.now() - state.fresh.at < 5 * 60e3) return state.fresh.byCode;
    const list = await api.latest({ hours: CFG.freshHours });
    state.fresh = { at: Date.now(), byCode: new Map(list.map(m => [m.station_code, m])) };
    return state.fresh.byCode;
  }
  const staleTag = () => `<span class="tag" title="Brak pomiaru temperatury z ostatnich ${CFG.freshHours} h">nieaktualne</span>`;

  function parseRoute() {
    const h = decodeURIComponent((location.hash || '').slice(1));
    if (h === 'stations') return { name: 'stations' };
    if (/^station-[\w-]+$/.test(h)) return { name: 'station', code: h.slice(8) };
    return { name: 'dashboard' };
  }
  function errorState(err) {
    const target = `<code>${esc(CFG.apiBase)}</code>`;
    const why = err.status === 0
      ? `Brak połączenia z API (${target}). Sprawdź, czy backend działa; darmowa instancja na Renderze budzi się do 50 s. Jeśli frontend działa pod inną domeną niż API, backend musi na nią zezwolić (CORS).`
      : `API zwróciło błąd ${err.status}. Spróbuj ponownie za chwilę.`;
    return `<div class="state"><h2 class="h2">Nie udało się pobrać danych</h2><p class="c2">${why}</p>
      <button class="btn" type="button" data-action="refresh">${icon('refresh')}Spróbuj ponownie</button></div>`;
  }
  let lastKey = '';
  async function render() {
    const route = parseRoute();
    const seq = ++state.renderSeq;
    const key = route.name + (route.code || '');
    document.querySelectorAll('[data-nav]').forEach(a => {
      if (a.dataset.nav === (route.name === 'station' ? 'stations' : route.name)) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    state.chartObserver?.disconnect();
    if (key !== lastKey) view.innerHTML = '<p class="loading">Ładowanie danych…</p>';
    try {
      if (route.name === 'dashboard') await renderDashboard(seq);
      else if (route.name === 'stations') await renderStations(seq);
      else await renderStation(route.code, seq);
    } catch (err) {
      if (seq === state.renderSeq) view.innerHTML = errorState(err);
    }
    if (key !== lastKey) window.scrollTo(0, 0);
    lastKey = key;
  }
  window.addEventListener('hashchange', () => { state.showAllHistory = false; render(); });

  /* ---------- Pogoda (dashboard) ---------- */
  function sparkline(points) {
    if (points.length < 2) return '<div class="spark spark--empty">za mało pomiarów na wykres</div>';
    const t0 = points[0][0], t1 = points[points.length - 1][0];
    let lo = Math.min(...points.map(p => p[1])), hi = Math.max(...points.map(p => p[1]));
    if (hi - lo < 1) { lo -= 0.5; hi += 0.5; }
    const W = 100, H = 36;
    const x = t => ((t - t0) / (t1 - t0 || 1)) * W, y = v => H - ((v - lo) / (hi - lo)) * H;
    const pts = points.map(([t, v]) => `${x(t).toFixed(2)},${y(v).toFixed(2)}`).join(' ');
    const zero = lo < 0 && hi > 0 ? `<line class="zero" x1="0" x2="${W}" y1="${y(0).toFixed(2)}" y2="${y(0).toFixed(2)}"/>` : '';
    const last = points[points.length - 1][1];
    return `<div class="spark"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${zero}<polyline points="${pts}"/></svg>
      <span class="spark-end" style="top:calc(${((y(last) / H) * 100).toFixed(1)}% - 3px)"></span></div>`;
  }
  function measuredLabel(iso, reference) {
    if (!iso) return 'brak pomiaru';
    return reference && fmtDate(iso) === fmtDate(reference) ? `pomiar ${fmtTime(iso)}` : `pomiar ${fmtDateTime(iso)}`;
  }
  async function loadCard(code) {
    try {
      const [station, history] = await Promise.all([api.station(code), api.measurements(code, { hours: 24 })]);
      return { code, station, history };
    } catch (err) {
      if (err.status === 404) return { code, missing: true };
      throw err;
    }
  }
  function stationCard(card, reference, fresh) {
    if (card.missing) {
      return `<div class="station"><div class="st-head"><span class="st-name">Nieznana stacja</span><span class="mono c3">${esc(card.code)}</span></div>
        <p class="c2" style="font-size:13px">API nie zna stacji o tym kodzie. Popraw listę <span class="mono">watched</span> w config.js.</p></div>`;
    }
    const s = card.station, m = s.latest || {};
    const points = card.history.filter(x => x.air_temp_date && x.air_temp != null)
      .map(x => [ts(x.air_temp_date), x.air_temp]).sort((a, b) => a[0] - b[0]);
    const vals = points.map(p => p[1]);
    const stale = !fresh.has(s.code);
    return `<a class="station${stale ? ' is-stale' : ''}" href="#station-${esc(s.code)}">
      <div class="st-head"><span class="st-name" title="${esc(displayName(s.name))}">${esc(displayName(s.name))}</span><span class="mono c3">${esc(s.code)}</span></div>
      <div class="st-now"><span class="st-temp${stale ? ' c3' : tempCls(m.air_temp)}">${fmtTemp(m.air_temp)}</span>
        <span class="meta">${stale ? `${staleTag()} ` : ''}${measuredLabel(m.air_temp_date, reference)}</span></div>
      <div class="spark-wrap">${sparkline(points)}
        <div class="spark-meta"><span>${points.length} ${plural(points.length, 'pomiar', 'pomiary', 'pomiarów')} · 24 h</span><span>${vals.length > 1 ? `min ${fmtDeg(Math.min(...vals))} · max ${fmtDeg(Math.max(...vals))}` : ''}</span></div></div>
      <dl class="st-metrics">
        <div><dt>Grunt</dt><dd class="${tempCls(m.ground_temp).trim()}">${fmtTemp(m.ground_temp)}</dd></div>
        <div><dt>Wiatr</dt><dd>${fmtWind(m.wind_speed)}</dd></div>
        <div><dt>Wilg.</dt><dd>${fmtPct(m.humidity)}</dd></div>
        <div><dt>Opad</dt><dd>${fmtRain(m.rainfall)}</dd></div>
      </dl></a>`;
  }
  async function renderDashboard(seq) {
    const [stats, cards, fresh] = await Promise.all([api.stats({ hours: 24 }), Promise.all(CFG.watched.map(loadCard)), freshLatest()]);
    if (seq !== state.renderSeq) return;
    setSync(stats.last_sync);
    const newest = cards.map(c => c.station?.latest?.air_temp_date).filter(Boolean).sort().pop();
    const cell = v => `<td class="${tempCls(v).trim()}">${fmtTemp(v)}</td>`;
    view.innerHTML = `
      <section class="page-head">
        <div>
          <p class="eyebrow">${newest ? `${weekday(newest)}, ${fmtDate(newest)} · pomiar ${fmtTime(newest)}` : 'Brak pomiarów'}</p>
          <h1 class="h1">Aktualna pogoda</h1>
        </div>
        <div class="head-actions">
          <form class="input" id="dash-search" role="search">${icon('search')}<input id="dash-search-input" type="search" placeholder="Szukaj stacji" aria-label="Szukaj stacji" autocomplete="off"></form>
          <button class="btn" type="button" data-action="refresh">${icon('refresh')}<span class="d-only">Odśwież</span><span class="sr-only m-only">Odśwież</span></button>
        </div>
      </section>

      <section class="block" aria-labelledby="sum-h">
        <div class="block-head"><div class="block-title"><h2 class="h2" id="sum-h">Podsumowanie pomiarów</h2><span class="meta">ostatnie 24 h · wszystkie stacje</span></div></div>
        <table class="matrix">
          <thead><tr><th><span class="sr-only">Wielkość</span></th>
            <th><span class="d-only">Maksimum</span><span class="m-only">Maks.</span></th>
            <th><span class="d-only">Minimum</span><span class="m-only">Min.</span></th>
            <th><span class="d-only">Średnia</span><span class="m-only">Śr.</span></th>
            <th><span class="d-only">Wilgotność</span><span class="m-only">Wilg.</span></th></tr></thead>
          <tbody>
            <tr><th scope="row">Powietrze<span>temperatura</span></th>${cell(stats.highest_air_temp)}${cell(stats.lowest_air_temp)}${cell(stats.average_air_temp)}
              <td class="mx-hum" rowspan="2">${fmtPct(stats.average_humidity, 1)}<small class="d-only">średnia względna</small></td></tr>
            <tr><th scope="row">Grunt<span>temperatura</span></th>${cell(stats.highest_ground_temp)}${cell(stats.lowest_ground_temp)}${cell(stats.average_ground_temp)}</tr>
          </tbody>
        </table>
      </section>

      <section class="block" aria-labelledby="st-h">
        <div class="block-head">
          <div class="block-title"><h2 class="h2" id="st-h">Obserwowane stacje</h2><span class="meta">${cards.length} ${plural(cards.length, 'stacja', 'stacje', 'stacji')} · ostatnie 24 h</span></div>
          <a class="link" href="#stations">Wszystkie stacje${icon('arrow')}</a>
        </div>
        ${cards.length ? `<div class="cards">${cards.map(c => stationCard(c, newest, fresh)).join('')}</div>`
          : '<div class="state"><p class="c2">Lista obserwowanych stacji jest pusta. Dodaj kody stacji do <span class="mono">watched</span> w config.js.</p></div>'}
      </section>`;
  }

  /* ---------- Stacje ---------- */
  const MAP_W = 360, MAP_H = 346;
  const mx = lon => (lon - 14.0) * 34.95, my = lat => (55.0 - lat) * 56.74;
  const OUTLINE = [[14.2,53.9],[14.9,54.05],[15.9,54.25],[16.9,54.6],[17.9,54.83],[18.4,54.79],[18.6,54.45],[19.0,54.35],[19.6,54.45],[20.5,54.4],[21.5,54.33],[22.8,54.37],[23.5,54.1],[23.9,53.6],[23.9,53.15],[23.6,52.7],[23.2,52.3],[23.6,52.0],[23.65,51.6],[23.9,51.1],[24.15,50.85],[23.7,50.4],[23.2,50.1],[22.7,49.5],[22.6,49.1],[22.0,49.2],[21.3,49.45],[20.6,49.4],[20.0,49.2],[19.5,49.55],[18.9,49.5],[18.6,49.9],[18.0,50.05],[17.6,50.25],[17.0,50.4],[16.6,50.1],[16.25,50.4],[16.0,50.6],[15.4,50.75],[14.85,50.87],[15.0,51.1],[14.75,51.55],[14.6,51.85],[14.75,52.1],[14.55,52.6],[14.15,52.85],[14.4,53.25]];

  // The map shows every station, so it pages through the whole list once (max 100 per request).
  async function allStations() {
    if (state.allStations) return state.allStations;
    const first = await api.stations({ limit: MAX_LIMIT, offset: 0 });
    const rest = [];
    for (let offset = MAX_LIMIT; offset < first.count; offset += MAX_LIMIT) rest.push(api.stations({ limit: MAX_LIMIT, offset }));
    const pages = [first, ...(await Promise.all(rest))];
    state.allStations = pages.flatMap(p => p.results);
    return state.allStations;
  }
  function nowCell(code) {
    const m = state.fresh?.byCode.get(code);
    if (!m) return staleTag();
    return `<span class="${tempCls(m.air_temp).trim()}">${fmtTemp(m.air_temp)}</span> <span class="c3">${m.air_temp_date ? fmtTime(m.air_temp_date) : ''}</span>`;
  }
  function stationRow(s) {
    return `<tr data-code="${esc(s.code)}">
      <td class="strong"><a href="#station-${esc(s.code)}">${esc(displayName(s.name))}</a></td>
      <td class="mono">${esc(s.code)}</td>
      <td class="r now-cell">${nowCell(s.code)}</td>
      <td class="mono r col-coord">${fmtCoord(s.latitude, 'N', 'S')}</td>
      <td class="mono r col-coord">${fmtCoord(s.longitude, 'E', 'W')}</td>
      <td class="r go">${icon('arrow')}</td></tr>`;
  }
  async function renderStations(seq) {
    const [page, all, fresh] = await Promise.all([
      api.stations({ search: state.query.trim(), ordering: state.ordering, limit: PAGE_SIZE, offset: 0 }),
      allStations(),
      freshLatest(),
    ]);
    if (seq !== state.renderSeq) return;
    state.rows = page.results;
    state.rowsCount = page.count;
    const outline = 'M' + OUTLINE.map(([lo, la]) => `${mx(lo).toFixed(1)} ${my(la).toFixed(1)}`).join(' L') + ' Z';
    // Stations without a recent measurement are drawn first (underneath) and lighter.
    const located = all.filter(s => s.latitude != null && s.longitude != null)
      .sort((a, b) => Number(fresh.has(a.code)) - Number(fresh.has(b.code)));
    const pts = located.map(s => {
      const x = mx(s.longitude), y = my(s.latitude);
      const cls = fresh.has(s.code) ? 'pt' : 'pt is-stale';
      return `<rect class="${cls}" data-code="${esc(s.code)}" x="${(x - 1.5).toFixed(1)}" y="${(y - 1.5).toFixed(1)}" width="3" height="3"/>`;
    }).join('');
    view.innerHTML = `
      <section class="page-head"><div>
        <p class="eyebrow">${all.length} ${plural(all.length, 'stacja', 'stacje', 'stacji')} IMGW · ${fresh.size} z pomiarem z ostatnich ${CFG.freshHours} h</p>
        <h1 class="h1">Stacje</h1>
      </div></section>
      <section class="block">
        <div class="toolbar">
          <label class="input" for="station-search">${icon('search')}<input id="station-search" type="search" placeholder="Szukaj po nazwie, np. krakow" value="${esc(state.query)}" autocomplete="off"></label>
          <div class="seg" role="group" aria-label="Sortowanie po nazwie">
            <button type="button" data-sort="name" aria-pressed="${state.ordering === 'name'}">A–Z</button>
            <button type="button" data-sort="-name" aria-pressed="${state.ordering === '-name'}">Z–A</button>
          </div>
          <span class="meta" id="result-count"></span>
        </div>
        <div class="split">
          <div class="table-col">
            <div class="table-wrap"><table class="table">
              <thead><tr><th>Nazwa</th><th>Kod IMGW</th><th class="r">Teraz</th><th class="r col-coord">Szerokość</th><th class="r col-coord">Długość</th><th><span class="sr-only">Szczegóły</span></th></tr></thead>
              <tbody id="stations-body"></tbody>
            </table></div>
            <div class="table-foot"><span class="meta" id="table-info"></span><span id="more-slot"></span></div>
          </div>
          <aside class="map-col" aria-label="Mapa stacji">
            <div class="map-head"><span>Mapa</span><span>lat / lon</span></div>
            <div class="map" id="map">
              <svg viewBox="0 0 ${MAP_W} ${MAP_H}" role="img" aria-label="Mapa ${all.length} stacji IMGW">
                <path class="land" d="${outline}"/>
                <g class="crosshair" visibility="hidden"><line class="cross cross-x" x1="0" x2="${MAP_W}"/><line class="cross cross-y" y1="0" y2="${MAP_H}"/></g>
                <g id="pts">${pts}</g>
                <rect class="sel" width="8" height="8" x="-20" y="-20" visibility="hidden"/>
              </svg>
              <div class="map-label" hidden></div>
            </div>
            <div class="map-foot"><span><i></i>pomiar ≤ ${CFG.freshHours} h</span><span><i class="stale-sw"></i>nieaktualna</span><span><i class="sel-sw"></i>wskazana</span></div>
          </aside>
        </div>
      </section>`;
    fillStationRows();
    setupMapHover();
  }
  async function reloadStationRows() {
    const seq = ++state.listSeq;
    const page = await api.stations({ search: state.query.trim(), ordering: state.ordering, limit: PAGE_SIZE, offset: 0 });
    if (seq !== state.listSeq) return;
    state.rows = page.results;
    state.rowsCount = page.count;
    fillStationRows();
  }
  async function loadMoreStations(button) {
    button.disabled = true;
    const seq = state.listSeq;
    const page = await api.stations({ search: state.query.trim(), ordering: state.ordering, limit: PAGE_SIZE, offset: state.rows.length });
    if (seq !== state.listSeq) return;
    state.rows = state.rows.concat(page.results);
    state.rowsCount = page.count;
    fillStationRows();
  }
  function fillStationRows() {
    const body = document.getElementById('stations-body');
    if (!body) return;
    const q = state.query.trim();
    body.innerHTML = state.rows.length
      ? state.rows.map(stationRow).join('')
      : `<tr><td colspan="6" class="empty-cell">Brak stacji pasujących do „${esc(q)}”.</td></tr>`;
    document.getElementById('result-count').textContent = `${state.rowsCount} ${plural(state.rowsCount, 'wynik', 'wyniki', 'wyników')}`;
    document.getElementById('table-info').textContent = `${state.rows.length} z ${state.rowsCount}`;
    document.getElementById('more-slot').innerHTML = state.rows.length < state.rowsCount
      ? `<button class="btn btn--ghost" type="button" data-action="more-stations">Pokaż kolejne ${Math.min(PAGE_SIZE, state.rowsCount - state.rows.length)}</button>` : '';
    // While searching, emphasise the matches on the map (all of them once every page is loaded).
    const codes = new Set(state.rows.map(r => r.code));
    const complete = state.rows.length === state.rowsCount;
    document.querySelectorAll('#pts .pt').forEach(pt => {
      pt.classList.toggle('is-dim', Boolean(q) && complete && !codes.has(pt.dataset.code));
      pt.classList.toggle('is-match', Boolean(q) && codes.has(pt.dataset.code));
    });
    state.active = undefined;
    setActive(null);
  }
  function setActive(code) {
    if (code === state.active) return;
    state.active = code;
    document.querySelectorAll('#stations-body tr.is-active').forEach(r => r.classList.remove('is-active'));
    const map = document.getElementById('map');
    if (!map) return;
    const svg = map.querySelector('svg'), cross = svg.querySelector('.crosshair'), sel = svg.querySelector('.sel'), label = map.querySelector('.map-label');
    const s = code ? (state.allStations || []).find(x => x.code === code) : null;
    map.classList.toggle('is-pointing', Boolean(s));
    if (!s || s.latitude == null || s.longitude == null) { cross.setAttribute('visibility', 'hidden'); sel.setAttribute('visibility', 'hidden'); label.hidden = true; return; }
    document.querySelector(`#stations-body tr[data-code="${CSS.escape(code)}"]`)?.classList.add('is-active');
    const x = mx(s.longitude), y = my(s.latitude);
    svg.querySelector('.cross-x').setAttribute('y1', y); svg.querySelector('.cross-x').setAttribute('y2', y);
    svg.querySelector('.cross-y').setAttribute('x1', x); svg.querySelector('.cross-y').setAttribute('x2', x);
    cross.setAttribute('visibility', 'visible');
    sel.setAttribute('x', x - 4); sel.setAttribute('y', y - 4); sel.setAttribute('visibility', 'visible');
    const m = state.fresh?.byCode.get(code);
    const reading = m ? `${fmtTemp(m.air_temp)} · ${m.air_temp_date ? fmtTime(m.air_temp_date) : ''}` : `brak pomiaru z ${CFG.freshHours} h`;
    label.innerHTML = `<b>${esc(displayName(s.name))}</b><span>${reading}</span><span>${fmtCoord(s.latitude, 'N', 'S')} · ${fmtCoord(s.longitude, 'E', 'W')}</span>`;
    label.hidden = false;
    const mr = map.getBoundingClientRect(), sr = svg.getBoundingClientRect();
    const k = sr.width / MAP_W, ox = sr.left - mr.left, oy = sr.top - mr.top;
    let left = ox + x * k + 10;
    if (left + label.offsetWidth > map.clientWidth) left = ox + x * k - 10 - label.offsetWidth;
    let top = oy + y * k + 10;
    if (top + label.offsetHeight > map.clientHeight) top = oy + y * k - 10 - label.offsetHeight;
    label.style.left = `${Math.max(0, left)}px`;
    label.style.top = `${Math.max(0, top)}px`;
  }
  // Hovering the map picks the station nearest to the pointer (within 14 px), so the 3 px dots
  // do not have to be hit exactly; a click opens that station.
  function setupMapHover() {
    const svg = document.querySelector('#map svg');
    if (!svg) return;
    const points = (state.allStations || []).filter(s => s.latitude != null && s.longitude != null)
      .map(s => [mx(s.longitude), my(s.latitude), s.code]);
    const nearest = e => {
      const r = svg.getBoundingClientRect();
      const k = MAP_W / r.width;
      const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
      let best = null, bestD = (14 * k) ** 2;
      for (const [px, py, code] of points) {
        const d = (px - x) ** 2 + (py - y) ** 2;
        if (d < bestD) { bestD = d; best = code; }
      }
      return best;
    };
    svg.addEventListener('pointermove', e => setActive(nearest(e)));
    svg.addEventListener('pointerleave', () => setActive(null));
    svg.addEventListener('click', e => { const code = nearest(e); if (code) location.hash = `station-${code}`; });
  }

  /* ---------- Szczegóły stacji ---------- */
  async function renderStation(code, seq) {
    let station;
    try {
      station = await api.station(code);
    } catch (err) {
      if (err.status !== 404) throw err;
      if (seq === state.renderSeq) {
        view.innerHTML = `<div class="state"><h1 class="h2">Nie znaleziono stacji o kodzie ${esc(code)}</h1><p class="c2">Wybierz stację z listy.</p><a class="btn btn--ghost" href="#stations">Lista stacji</a></div>`;
      }
      return;
    }
    const [history, stats, fresh] = await Promise.all([
      api.measurements(code, { hours: state.range, ordering: state.historyDesc ? '-air_temp_date' : 'air_temp_date' }),
      api.stats({ station: code, hours: state.range }),
      freshLatest(),
    ]);
    if (seq !== state.renderSeq) return;
    setSync(stats.last_sync);
    const s = station, m = s.latest;
    const stale = !fresh.has(s.code);
    const range = rangeLabel(state.range);
    const n = history.length;
    const nWord = `${n} ${plural(n, 'pomiar', 'pomiary', 'pomiarów')}`;
    const chrono = history.filter(x => x.air_temp_date).slice().sort((a, b) => ts(a.air_temp_date) - ts(b.air_temp_date));
    const rows = state.showAllHistory ? history : history.slice(0, 8);
    const latestOutside = Boolean(m?.air_temp_date) && !history.some(x => x.air_temp_date === m.air_temp_date);
    const seg = [12, 24, 168].map(h => `<button type="button" data-range="${h}" aria-pressed="${state.range === h}">${rangeLabel(h)}</button>`).join('');
    view.innerHTML = `
      <nav class="crumbs" aria-label="Ścieżka"><a href="#stations">Stacje</a><span>/</span><span aria-current="page">${esc(displayName(s.name))}</span></nav>
      <section class="page-head">
        <div>
          <p class="eyebrow">kod ${esc(s.code)} · ${fmtCoord(s.latitude, 'N', 'S')} · ${fmtCoord(s.longitude, 'E', 'W')}</p>
          <h1 class="h1">${esc(displayName(s.name))}</h1>
        </div>
        <div class="head-actions">
          <div class="seg" role="group" aria-label="Zakres czasu">${seg}</div>
          <button class="btn" type="button" data-action="refresh">${icon('refresh')}<span class="d-only">Odśwież</span><span class="sr-only m-only">Odśwież</span></button>
        </div>
      </section>
      <div class="detail">
        <section class="now" aria-labelledby="now-h">
          <p class="label" id="now-h">Ostatni pomiar ${stale ? staleTag() : ''}</p>
          <p class="mono c2" style="font-size:12px">${m?.air_temp_date ? fmtDateTime(m.air_temp_date) : m ? 'bez daty pomiaru temperatury' : 'brak pomiarów'}</p>
          <p class="display${stale ? ' c3' : tempCls(m?.air_temp)}">${fmtTemp(m?.air_temp)}</p>
          <p class="c2" style="font-size:13px;margin-top:6px">Temperatura powietrza</p>
          <dl class="rows">
            <div><dt>Temperatura gruntu</dt><dd class="${tempCls(m?.ground_temp).trim()}">${fmtTemp(m?.ground_temp)}</dd></div>
            <div><dt>Wiatr, średnia prędkość</dt><dd>${fmtWind(m?.wind_speed)}</dd></div>
            <div><dt>Wilgotność względna</dt><dd>${fmtPct(m?.humidity)}</dd></div>
            <div><dt>Opad, 10 min</dt><dd>${fmtRain(m?.rainfall)}</dd></div>
            <div><dt>Min powietrza, ${range}</dt><dd class="${tempCls(stats.lowest_air_temp).trim()}">${fmtTemp(stats.lowest_air_temp)}</dd></div>
            <div><dt>Max powietrza, ${range}</dt><dd class="${tempCls(stats.highest_air_temp).trim()}">${fmtTemp(stats.highest_air_temp)}</dd></div>
          </dl>
          ${stale ? `<p class="note">Stacja nie przysłała pomiaru temperatury od ponad ${CFG.freshHours} h, więc te wartości mogą nie odpowiadać obecnej pogodzie.</p>` : ''}
          ${latestOutside ? `<p class="note">Ostatni pomiar jest starszy niż ${range}, dlatego nie ma go na wykresie ani w historii.</p>` : ''}
        </section>
        <section class="chart-sec" aria-labelledby="chart-h">
          <div class="chart-head">
            <div><h2 class="h2" id="chart-h">Temperatura, ostatnie ${range}</h2>
              <p class="meta">${chrono.length ? `${fmtShort(chrono[0].air_temp_date)} – ${fmtShort(chrono[chrono.length - 1].air_temp_date)}` : 'brak pomiarów w tym oknie'}</p></div>
            <div class="legend"><span><i class="leg-air"></i>powietrze</span><span><i class="leg-ground"></i>grunt</span></div>
          </div>
          <div class="chart" id="chart"></div>
        </section>
      </div>
      <section class="block" aria-labelledby="hist-h">
        <div class="block-head">
          <div class="block-title"><h2 class="h2" id="hist-h">Historia pomiarów</h2><span class="meta">${nWord} · ${range}</span></div>
          <div class="seg" role="group" aria-label="Kolejność">
            <button type="button" data-order="desc" aria-pressed="${state.historyDesc}">Najnowsze</button>
            <button type="button" data-order="asc" aria-pressed="${!state.historyDesc}">Najstarsze</button>
          </div>
        </div>
        <div class="panel">
          <div class="table-wrap"><table class="table" style="min-width:680px">
            <thead><tr><th>Czas pomiaru</th><th class="r">Powietrze</th><th class="r">Grunt</th><th class="r">Wiatr</th><th class="r">Wilgotność</th><th class="r">Opad 10 min</th></tr></thead>
            <tbody>${rows.length ? rows.map(x => `<tr><td class="mono strong">${x.air_temp_date ? fmtDateTime(x.air_temp_date) : '—'}</td>
              <td class="r strong${tempCls(x.air_temp)}">${fmtTemp(x.air_temp)}</td><td class="r${tempCls(x.ground_temp)}">${fmtTemp(x.ground_temp)}</td>
              <td class="r">${fmtWind(x.wind_speed)}</td><td class="r">${fmtPct(x.humidity)}</td><td class="r">${fmtRain(x.rainfall)}</td></tr>`).join('')
              : `<tr><td colspan="6" class="empty-cell">Brak pomiarów z ostatnich ${range}.</td></tr>`}</tbody>
          </table></div>
          <div class="table-foot"><span class="meta">${rows.length} z ${n}</span>
            ${n > 8 ? `<button class="btn btn--ghost" type="button" data-action="more-history">${state.showAllHistory ? 'Pokaż mniej' : 'Pokaż wszystkie'}</button>` : ''}</div>
        </div>
      </section>`;
    setupChart(document.getElementById('chart'), chrono, range);
  }

  /* ---------- Chart: air (solid) vs ground (dashed), one °C axis, time on x ---------- */
  function setupChart(host, chrono, range) {
    const data = {
      times: chrono.map(x => ts(x.air_temp_date)),
      air: chrono.map(x => x.air_temp),
      ground: chrono.map(x => x.ground_temp),
    };
    const usable = s => data[s].filter(v => v != null).length >= 2;
    if (!usable('air') && !usable('ground')) {
      host.className = 'chart-empty';
      host.textContent = `Za mało pomiarów, żeby narysować wykres (${chrono.length} z ostatnich ${range}). Kolejne punkty pojawią się po następnych synchronizacjach z IMGW.`;
      return;
    }
    let lastW = 0;
    const draw = () => { const w = Math.round(host.clientWidth); if (w && w !== lastW) { lastW = w; drawChart(host, data); } };
    draw();
    state.chartObserver = new ResizeObserver(draw);
    state.chartObserver.observe(host);
  }
  function drawChart(host, { times, air, ground }) {
    const W = Math.round(host.clientWidth), H = 280;
    const narrow = W < 520;
    const L = 40, R = narrow ? 8 : 104, T = 8, B = 28, PW = W - L - R, PH = H - T - B;
    const vals = [...air, ...ground].filter(v => v != null);
    if (PW < 60) { host.innerHTML = ''; return; }
    const lo = Math.floor(Math.min(...vals)) - 1, hi = Math.ceil(Math.max(...vals)) + 1;
    const step = hi - lo >= 6 ? 2 : 1;
    const n = times.length, t0 = times[0], t1 = times[n - 1], span = Math.max(t1 - t0, HOUR);
    const x = t => L + ((t - t0) / span) * PW;
    const y = v => T + ((hi - v) / (hi - lo)) * PH;
    // Break the line where a value is missing or more than 3 h of data is absent.
    const path = vs => {
      let d = '', pen = false;
      vs.forEach((v, i) => {
        if (v == null) { pen = false; return; }
        if (i > 0 && times[i] - times[i - 1] > 3 * HOUR) pen = false;
        d += `${pen ? 'L' : 'M'}${x(times[i]).toFixed(1)} ${y(v).toFixed(1)}`;
        pen = true;
      });
      return d;
    };
    let svg = '';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      const gy = Math.round(y(v));
      svg += `<rect class="grid${v === 0 ? ' zero' : ''}" x="${L}" y="${gy}" width="${PW}" height="1"/>`;
      svg += `<text class="axis" x="${L - 10}" y="${gy}" text-anchor="end" dominant-baseline="middle">${signed(v, 0)}°</text>`;
    }
    // Time ticks aligned to Warsaw clock hours / midnights.
    const days = span > 48 * HOUR;
    const tickStep = days ? 24 * HOUR : span <= 13 * HOUR ? 2 * HOUR : (narrow ? 6 : 3) * HOUR;
    const off = tzOffset(t0);
    for (let t = Math.ceil((t0 + off) / tickStep) * tickStep - off; t <= t1; t += tickStep) {
      svg += `<text class="axis" x="${x(t).toFixed(1)}" y="${T + PH + 12}" text-anchor="middle" dominant-baseline="hanging">${days ? fmtDay(t) : fmtTime(t)}</text>`;
    }
    svg += `<path class="ln ln-ground" d="${path(ground)}"/><path class="ln ln-air" d="${path(air)}"/>`;
    const lastIdx = vs => { let i = vs.length - 1; while (i >= 0 && vs[i] == null) i--; return i; };
    const ends = [['air', air, 'powietrze'], ['ground', ground, 'grunt']]
      .map(([k, vs, label]) => { const i = lastIdx(vs); return i < 0 ? null : { k, label, v: vs[i], cx: x(times[i]), cy: y(vs[i]) }; })
      .filter(Boolean);
    const ly = ends.map(e => e.cy);
    if (ly.length === 2 && Math.abs(ly[0] - ly[1]) < 16) { const mid = (ly[0] + ly[1]) / 2, top = ly[0] <= ly[1] ? 0 : 1; ly[top] = mid - 8; ly[1 - top] = mid + 8; }
    ends.forEach((e, j) => {
      svg += `<rect class="mk-${e.k}" x="${(e.cx - 3.5).toFixed(1)}" y="${(e.cy - 3.5).toFixed(1)}" width="7" height="7"/>`;
      if (!narrow) svg += `<text class="end-label" x="${(e.cx + 12).toFixed(1)}" y="${ly[j].toFixed(1)}" dominant-baseline="middle">${e.label} ${fmtDeg(e.v)}</text>`;
    });
    svg += `<rect class="vline" x="0" y="${T}" width="1" height="${PH}" visibility="hidden"/>`;
    svg += `<rect class="mk-air hv" width="7" height="7" visibility="hidden"/><rect class="mk-ground hv" width="7" height="7" visibility="hidden"/>`;
    svg += `<rect class="hit" x="${L}" y="${T}" width="${PW}" height="${PH}"/>`;
    const aria = `Temperatura powietrza i gruntu od ${fmtDateTime(t0)} do ${fmtDateTime(t1)}. Strzałki w lewo i w prawo przesuwają odczyt.`;
    host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${esc(aria)}">${svg}</svg><div class="tip" hidden></div>`;

    const el = host.querySelector('svg'), tip = host.querySelector('.tip'), vline = el.querySelector('.vline');
    const [hA, hG] = el.querySelectorAll('.hv');
    let idx = n - 1;
    const place = (node, cx, v) => {
      if (v == null) { node.setAttribute('visibility', 'hidden'); return; }
      node.setAttribute('x', cx - 3.5); node.setAttribute('y', y(v) - 3.5); node.setAttribute('visibility', 'visible');
    };
    const show = i => {
      idx = Math.max(0, Math.min(n - 1, i));
      const cx = x(times[idx]);
      vline.setAttribute('x', cx - 0.5); vline.setAttribute('visibility', 'visible');
      place(hA, cx, air[idx]); place(hG, cx, ground[idx]);
      tip.innerHTML = `<span class="t">${fmtDateTime(times[idx])}</span>
        <p><i class="sw sw-air"></i>Powietrze<b>${fmtTemp(air[idx])}</b></p>
        <p><i class="sw sw-ground"></i>Grunt<b>${fmtTemp(ground[idx])}</b></p>`;
      tip.hidden = false;
      let left = cx + 12;
      if (left + tip.offsetWidth > W) left = cx - 12 - tip.offsetWidth;
      tip.style.left = `${Math.max(0, left)}px`;
      tip.style.top = `${T}px`;
    };
    const hide = () => { vline.setAttribute('visibility', 'hidden'); hA.setAttribute('visibility', 'hidden'); hG.setAttribute('visibility', 'hidden'); tip.hidden = true; };
    const nearest = t => { let best = 0; times.forEach((ti, i) => { if (Math.abs(ti - t) < Math.abs(times[best] - t)) best = i; }); return best; };
    const fromPointer = e => { const r = el.getBoundingClientRect(); show(nearest(t0 + ((e.clientX - r.left - L) / PW) * span)); };
    const hit = el.querySelector('.hit');
    hit.addEventListener('pointermove', fromPointer);
    hit.addEventListener('pointerdown', fromPointer);
    hit.addEventListener('pointerleave', hide);
    el.addEventListener('focus', () => show(idx));
    el.addEventListener('blur', hide);
    el.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); show(idx - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); show(idx + 1); }
      else if (e.key === 'Escape') hide();
    });
  }

  /* ---------- Interactions ---------- */
  let searchTimer;
  document.addEventListener('click', e => {
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) {
      state.ordering = sortBtn.dataset.sort;
      document.querySelectorAll('[data-sort]').forEach(b => b.setAttribute('aria-pressed', String(b === sortBtn)));
      reloadStationRows().catch(err => { view.innerHTML = errorState(err); });
      return;
    }
    const rangeBtn = e.target.closest('[data-range]');
    if (rangeBtn) { state.range = Number(rangeBtn.dataset.range); state.showAllHistory = false; render(); return; }
    const orderBtn = e.target.closest('[data-order]');
    if (orderBtn) { state.historyDesc = orderBtn.dataset.order === 'desc'; render(); return; }
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a === 'refresh') { state.allStations = null; state.fresh = null; render(); }
      else if (a === 'more-stations') loadMoreStations(act).catch(err => { view.innerHTML = errorState(err); });
      else if (a === 'more-history') { state.showAllHistory = !state.showAllHistory; render(); }
      return;
    }
    const row = e.target.closest('#stations-body tr[data-code]');
    if (row && !e.target.closest('a, button')) location.hash = `station-${row.dataset.code}`;
  });
  document.addEventListener('submit', e => {
    if (e.target.id !== 'dash-search') return;
    e.preventDefault();
    state.query = document.getElementById('dash-search-input').value;
    location.hash = 'stations';
  });
  document.addEventListener('input', e => {
    if (e.target.id !== 'station-search') return;
    state.query = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => reloadStationRows().catch(err => { view.innerHTML = errorState(err); }), 200);
  });
  // Table rows highlight their station on the map; the map itself is handled by setupMapHover().
  view.addEventListener('mouseover', e => {
    if (!document.getElementById('map') || e.target.closest('#map')) return;
    const row = e.target.closest('#stations-body tr[data-code]');
    setActive(row ? row.dataset.code : null);
  });
  view.addEventListener('focusin', e => {
    const row = e.target.closest('#stations-body tr[data-code]');
    if (row) setActive(row.dataset.code);
  });

  render();
  // The station list page has no stats call of its own; fill the sync status once at start.
  if (parseRoute().name === 'stations') api.stats({ hours: 1 }).then(s => setSync(s.last_sync)).catch(() => setSync(null));
})();
