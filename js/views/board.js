// A station's live board: what leaves or arrives next, and how late it is running.
import { html, useEffect, useRef, useState } from '../../vendor/preact-htm.js';
import { fetchBoard } from '../api.js';
import { boardRow, dayKey, dayLabel, flag, formatDuration } from '../model.js';
import { rememberStation, useStore } from '../store.js';
import { DataCredit, Icon, Loading, Notice, StopTime, ViewHeader, go, hrefFor } from '../ui.js';
import { StationPicker } from './find.js';

const REFRESH_MS = 60000;
const CITY_KM = 12, WIDE_KM = 60;

export function StationsView() {
  const store = useStore();
  const [picking, setPicking] = useState(false);
  const [near, setNear] = useState({ busy: false, problem: '' });
  const open = (p) => go('/board', p.city ? { c: p.id, n: p.name } : { s: p.id, n: p.name });

  function locate() {
    if (!navigator.geolocation) { setNear({ busy: false, problem: 'This phone does not share its location with web apps.' }); return; }
    setNear({ busy: true, problem: '' });
    navigator.geolocation.getCurrentPosition(
      // Rounded to about a kilometre: enough to find a station, without sending where you are exactly.
      ({ coords }) => { setNear({ busy: false, problem: '' }); go('/board', { c: `${coords.latitude.toFixed(2)},${coords.longitude.toFixed(2)}`, n: 'Near you' }); },
      (err) => setNear({ busy: false, problem: err.code === 1 ? 'Location is turned off for Milepost. Allow it in your phone settings, or search for a station.' : 'Your location could not be found. Search for a station instead.' }),
      { timeout: 12000, maximumAge: 300000 },
    );
  }

  return html`
    <div class="scroll">
      <header class="pagehead"><h1>Stations</h1></header>
      <section class="routeform">
        <button class="searchbtn" onClick=${() => setPicking(true)}><${Icon} name="find" size=${20}/>Search for a city or station</button>
        <button class="togglebtn is-flush" disabled=${near.busy} onClick=${locate}><${Icon} name="here" size=${20}/>${near.busy ? 'Finding you' : 'Trains near me'}</button>
        ${near.problem ? html`<p class="formnote" role="alert">${near.problem}</p>` : null}
        <p class="block-note">See what leaves and arrives next, with delays where the operator publishes them. Near me sends your rough location, to about a kilometre, to the train data service.</p>
      </section>
      ${store.recents.length ? html`
        <section class="suggest"><h2>Recent</h2></section>
        <ul class="stationlist">
          ${store.recents.map((s) => html`
            <li key=${s.id}><button onClick=${() => open(s)}>
              <span class="station-flag" aria-hidden="true">${flag(s.country) || ''}</span>
              <span class="station-text"><b>${s.name}</b>${s.city ? html`<small>All stations in this city</small>` : s.area ? html`<small>${s.area}</small>` : null}</span>
            </button></li>`)}
        </ul>` : null}
      <${DataCredit}/>
      ${picking ? html`<${StationPicker} cities=${true} title="City or station" onClose=${() => setPicking(false)} onPick=${(p) => { rememberStation(p); setPicking(false); open(p); }}/>` : null}
    </div>`;
}

function BoardRow({ row, arriving, showStation }) {
  return html`
    <li>
      <a class=${`boardrow ${row.cancelled ? 'is-off' : ''}`} href=${hrefFor('/train', { trip: row.tripId, [arriving ? 'to' : 'from']: row.stopId })}>
        <${StopTime} actual=${row.cancelled ? row.sched : row.time} sched=${row.sched} tz=${row.tz} class="boardrow-time"/>
        <span class="boardrow-main">
          <b>${row.place}</b>
          <small>${row.name}${showStation ? `, ${arriving ? 'at' : 'from'} ${row.station}` : ''}</small>
          ${row.cancelled ? html`<small class="is-bad">Cancelled</small>` : row.late >= 2 ? html`<small class="is-late">${formatDuration(row.late)} late</small>` : row.live ? html`<small class="is-ok">On time</small>` : null}
        </span>
        ${row.track ? html`<span class="boardrow-track"><small>Platform</small><b>${row.track}</b></span>` : null}
      </a>
    </li>`;
}

export function BoardView({ q }) {
  const [arriving, setArriving] = useState(false);
  const [data, setData] = useState({ status: 'loading', rows: [] });
  const [paging, setPaging] = useState(false);
  const paged = useRef(false);

  async function load(signal, quiet) {
    if (!quiet) setData({ status: 'loading', rows: [] });
    try {
      const ask = (km) => fetchBoard({ stopId: q.s, center: q.c, km, arriving }, signal);
      let r = await ask(CITY_KM);
      if (q.c && !r.items.length) r = await ask(WIDE_KM);
      setData({ status: 'done', rows: r.items.map((x) => boardRow(x, arriving)), next: r.next, at: Date.now() });
    } catch (err) {
      if (err.name !== 'AbortError' && !quiet) setData({ status: 'error', rows: [], message: err.message });
    }
  }

  useEffect(() => {
    const ctrl = new AbortController();
    paged.current = false;
    load(ctrl.signal);
    // Stops refreshing once later trains are loaded, so the list does not shrink under your thumb.
    const id = setInterval(() => { if (document.visibilityState === 'visible' && !paged.current) load(ctrl.signal, true); }, REFRESH_MS);
    return () => { ctrl.abort(); clearInterval(id); };
  }, [q.s, q.c, arriving]);

  async function later() {
    setPaging(true);
    paged.current = true;
    try {
      const r = await fetchBoard({ stopId: q.s, center: q.c, km: CITY_KM, arriving, cursor: data.next });
      setData((d) => {
        const seen = new Set(d.rows.map((x) => x.key));
        return { ...d, rows: [...d.rows, ...r.items.map((x) => boardRow(x, arriving)).filter((x) => !seen.has(x.key))], next: r.next };
      });
    } catch { /* the button stays, to try again */ } finally { setPaging(false); }
  }

  const rows = data.rows;
  const several = new Set(rows.map((r) => r.station)).size > 1;
  const day = (r) => dayKey(r.sched, r.tz);
  return html`
    <div class="scroll">
      <${ViewHeader} title=${q.n || 'Station'} sub="Live board, updated every minute" fallback="/stations"/>
      <div class="tabbar">
        <div class="segmented" role="group" aria-label="Choose a board">
          <button aria-pressed=${!arriving} onClick=${() => setArriving(false)}>Departures</button>
          <button aria-pressed=${arriving} onClick=${() => setArriving(true)}>Arrivals</button>
        </div>
      </div>
      ${data.status === 'loading' ? html`<${Loading} label="Reading the board"/>` : null}
      ${data.status === 'error' ? html`<${Notice} title="The board did not load" action=${html`<button class="primary" onClick=${() => load()}>Try again</button>`}>${data.message}<//>` : null}
      ${data.status === 'done' && !rows.length ? html`<${Notice} title="No trains listed">Nothing is listed here soon, or the operators here do not publish their timetables.<//>` : null}
      ${rows.length ? html`
        <ul class="board">
          ${rows.map((r, i) => html`
            ${i && day(r) !== day(rows[i - 1]) ? html`<li class="dayhead" key=${`d${day(r)}`}><h2>${dayLabel(r.sched, r.tz)}</h2></li>` : null}
            <${BoardRow} key=${r.key} row=${r} arriving=${arriving} showStation=${several}/>`)}
        </ul>
        ${data.next ? html`<button class="pagebtn" disabled=${paging} onClick=${later}>${paging ? 'Loading' : 'Later trains'}</button>` : null}
        <${DataCredit}/>` : null}
    </div>`;
}
