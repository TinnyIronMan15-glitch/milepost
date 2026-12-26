// Adding a train you have already taken: two places, a date, then pick the train from that day.
import { html, useEffect, useMemo, useState } from '../../vendor/preact-htm.js';
import { completePastTrain, countryAt, trainsOnDate } from '../api.js';
import {
  clockAt, dayKey, dayLabelYear, formatDuration, fromStop, retimeTrain, toStopOf, trainLabel, tripFacts,
} from '../model.js';
import { addTrip, rememberRoute, rememberStation, saveFailed, useStore } from '../store.js';
import { Clock, DataCredit, Icon, Loading, Notice, ViewHeader, distanceText, go, hrefFor, plural } from '../ui.js';
import { StationPicker } from './find.js';

const today = () => dayKey(new Date().toISOString());

// Kept outside the component so the form survives a trip to the train list and back.
export const past = { from: null, to: null, date: '' };

// "2026-07-04" as "Sat, 4 Jul 2026".
const dateText = (date) => dayLabelYear(`${date}T12:00:00Z`, 'UTC');

export function PastRideView() {
  const [, redraw] = useState(0);
  const store = useStore();
  const [picking, setPicking] = useState(null);
  const [problem, setProblem] = useState('');
  const update = (patch) => { Object.assign(past, patch); setProblem(''); redraw((n) => n + 1); };

  function pick(place) {
    rememberStation(place);
    update({ [picking]: place });
    setPicking(null);
  }

  function show() {
    if (!past.from || !past.to) { setProblem('Choose where you left from and where you arrived.'); return; }
    if (past.from.id === past.to.id) { setProblem('Choose two different places.'); return; }
    if (!past.date) { setProblem('Choose the date you travelled.'); return; }
    if (past.date > today()) { setProblem('That date is still to come. For a future train, use Find.'); return; }
    rememberRoute(past.from, past.to);
    go('/passport/trains', { d: past.date });
  }

  return html`
    <div class="scroll">
      <${ViewHeader} title="Add a past train" sub="Say where and when, then pick your train" fallback="/passport"/>
      <section class="routeform">
        <div class="routefields">
          <button class=${`routefield ${past.from ? '' : 'is-empty'}`} onClick=${() => setPicking('from')}>
            <i class="node" aria-hidden="true"></i><small>From</small><b>${past.from?.name || 'City or station'}</b>
          </button>
          <button class=${`routefield ${past.to ? '' : 'is-empty'}`} onClick=${() => setPicking('to')}>
            <i class="node" aria-hidden="true"></i><small>To</small><b>${past.to?.name || 'City or station'}</b>
          </button>
          <button class="iconbtn swap" aria-label="Swap places" onClick=${() => update({ from: past.to, to: past.from })}><${Icon} name="swap" size=${22}/></button>
        </div>
        <label class="field">Date you left
          <input id="past-date" type="date" value=${past.date} max=${today()} onInput=${(e) => update({ date: e.target.value })}/>
        </label>
        ${problem ? html`<p class="formnote" role="alert">${problem}</p>` : null}
        <button class="primary" onClick=${show}>Show trains</button>
        <a class="linkbtn is-center" href=${hrefFor('/passport/manual')}>Enter a train by hand</a>
      </section>
      ${store.routes.length ? html`
        <section class="suggest">
          <h2>Your routes</h2>
          <ul>${store.routes.map((r) => html`
            <li key=${`${r.from.id}${r.to.id}`}><button onClick=${() => update({ from: r.from, to: r.to })}><span>${r.from.name} to ${r.to.name}</span><small>Use this</small></button></li>`)}</ul>
        </section>` : null}
      ${picking ? html`<${StationPicker} cities=${true} title=${picking === 'from' ? 'Where you left from' : 'Where you arrived'} onPick=${pick} onClose=${() => setPicking(null)}/>` : null}
    </div>`;
}

const DAYPARTS = [
  { id: 'all', label: 'All day', has: () => true },
  { id: 'morning', label: 'Morning', has: (h) => h < 12 },
  { id: 'afternoon', label: 'Afternoon', has: (h) => h >= 12 && h < 17 },
  { id: 'evening', label: 'Evening', has: (h) => h >= 17 },
];
const PAGE = 25;

function PickRow({ journey, similar, open, saved, onOpen, onAdded }) {
  const first = journey.trains[0], last = journey.trains[journey.trains.length - 1];
  const from = fromStop(first), to = toStopOf(last);
  const single = journey.trains.length === 1;
  const [dep, setDep] = useState(clockAt(from.schedDep, from.tz));
  const [arr, setArr] = useState(clockAt(to.schedArr, to.tz));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const km = journey.trains.reduce((n, t) => n + tripFacts(t).km, 0);
  const store = useStore();

  async function add() {
    if (!dep || !arr) { setProblem('Fill in both times.'); return; }
    setBusy(true);
    setProblem('');
    try {
      const done = [];
      for (const t of journey.trains) {
        let train = await completePastTrain(t, { similar, date: past.date });
        if (similar && single) train = retimeTrain(train, dep, arr);
        done.push(train);
      }
      if (+new Date(toStopOf(done[done.length - 1]).arr) > Date.now()) { setProblem('That arrival time has not happened yet.'); return; }
      for (const train of done) {
        const a = fromStop(train), b = toStopOf(train);
        const [ca, cb] = await Promise.all([countryAt(a.lat, a.lon), countryAt(b.lat, b.lon)]);
        addTrip(train, { countries: { from: ca, to: cb } });
      }
      if (saveFailed()) { setProblem('Your phone would not save this. Free up some storage and try again.'); return; }
      onAdded();
    } finally {
      setBusy(false);
    }
  }

  return html`
    <li class=${open ? 'is-open' : ''}>
      <button class="pickrow" aria-expanded=${open} onClick=${onOpen}>
        <span class="pickrow-times"><${Clock} iso=${from.schedDep} tz=${from.tz}/><${Clock} iso=${to.schedArr} tz=${to.tz}/></span>
        <span class="pickrow-who">
          <b>${journey.trains.map(trainLabel).join(', then ')}</b>
          <small>${journey.operators.join(', ') || 'Operator not listed'}</small>
        </span>
        <span class="pickrow-end">
          ${saved ? html`<span class="saved"><${Icon} name="check" size=${18}/>Added</span>` : html`<b>${formatDuration(journey.minutes)}</b>`}
          <small>${single ? 'Direct' : plural(journey.changes, 'change')}</small>
        </span>
      </button>
      ${open ? html`
        <div class="pickpanel">
          <p>${from.name} to ${to.name}, about ${distanceText(km, store.prefs.units)}${single ? '' : `. Changes at ${journey.trains.slice(1).map((t) => fromStop(t).name).join(', ')}`}.</p>
          ${saved ? html`<a class="outbtn" href=${hrefFor('/passport')}>See it in Passport</a>` : html`
            ${similar && single ? html`
              <div class="datetime">
                <label>Departed<input type="time" value=${dep} onInput=${(e) => setDep(e.target.value)}/></label>
                <label>Arrived<input type="time" value=${arr} onInput=${(e) => setArr(e.target.value)}/></label>
              </div>
              <p class="block-note">If your ticket shows other times, change them here.</p>` : null}
            ${problem ? html`<p class="formnote" role="alert">${problem}</p>` : null}
            <button class="primary" disabled=${busy} onClick=${add}>${busy ? 'Adding' : single ? 'I took this train' : `I took these ${journey.trains.length} trains`}</button>`}
        </div>` : null}
    </li>`;
}

export function PastTrainsView() {
  const [data, setData] = useState({ status: 'loading', journeys: [], similar: '' });
  const [part, setPart] = useState('all');
  const [directOnly, setDirectOnly] = useState(false);
  const [open, setOpen] = useState('');
  const [added, setAdded] = useState({});
  const [limit, setLimit] = useState(PAGE);
  const [tries, setTries] = useState(0);
  const ready = past.from && past.to && past.date;

  useEffect(() => {
    if (!ready) { go('/passport/add'); return undefined; }
    const ctrl = new AbortController();
    setData({ status: 'loading', journeys: [], similar: '' });
    trainsOnDate(past, ctrl.signal)
      .then((r) => setData({ status: 'done', ...r }))
      .catch((err) => { if (err.name !== 'AbortError') setData({ status: 'error', journeys: [], similar: '', message: err.message }); });
    return () => ctrl.abort();
  }, [tries]);

  const hour = (j) => +clockAt(j.trains[0].stops[j.trains[0].board].schedDep, fromStop(j.trains[0]).tz).slice(0, 2);
  const parts = useMemo(() => DAYPARTS.filter((p) => p.id === 'all' || data.journeys.some((j) => p.has(hour(j)))), [data.journeys]);
  const shown = useMemo(() => {
    const p = DAYPARTS.find((x) => x.id === part);
    return data.journeys.filter((j) => p.has(hour(j)) && (!directOnly || !j.changes));
  }, [data.journeys, part, directOnly]);
  const mixed = data.journeys.some((j) => j.changes) && data.journeys.some((j) => !j.changes);

  if (!ready) return null;
  const byHand = html`<a class="outbtn" href=${hrefFor('/passport/manual')}>Enter my train by hand</a>`;

  return html`
    <div class="scroll">
      <${ViewHeader} title=${`${past.from.name} to ${past.to.name}`} sub=${dateText(past.date)} fallback="/passport/add"/>
      ${data.status === 'loading' ? html`<${Loading} label="Finding that day's trains"/>` : null}
      ${data.status === 'error' ? html`
        <${Notice} title="The trains did not load"
          action=${html`<div class="stackbtns"><button class="primary" onClick=${() => setTries(tries + 1)}>Try again</button>${byHand}</div>`}>${data.message}<//>` : null}
      ${data.status === 'done' && !data.journeys.length ? html`
        <${Notice} title="No trains found" action=${html`<div class="stackbtns">${byHand}</div>`}>
          The operator may not publish its timetable, or this route has no train on that day. You can still add your train yourself.
        <//>` : null}

      ${data.journeys.length ? html`
        ${data.similar ? html`
          <aside class="similar">
            <p><b>These are a similar day's trains.</b> The timetable for ${dateText(past.date)} is no longer available, so this list is from ${dateText(data.similar)}. Your train may have had other times or another number.</p>
          </aside>` : null}
        ${parts.length > 2 || mixed ? html`
          <div class="filters" role="group" aria-label="Narrow the list">
            ${parts.length > 2 ? parts.map((p) => html`<button class="chip" aria-pressed=${part === p.id} onClick=${() => { setPart(p.id); setLimit(PAGE); }}>${p.label}</button>`) : null}
            ${mixed ? html`<button class="chip" aria-pressed=${directOnly} onClick=${() => setDirectOnly(!directOnly)}>Direct only</button>` : null}
          </div>` : null}
        <ul class="picklist">
          ${shown.slice(0, limit).map((j) => html`
            <${PickRow} key=${j.id} journey=${j} similar=${data.similar} open=${open === j.id} saved=${!!added[j.id]}
              onOpen=${() => setOpen(open === j.id ? '' : j.id)} onAdded=${() => setAdded((a) => ({ ...a, [j.id]: true }))}/>`)}
        </ul>
        ${!shown.length ? html`<p class="hint">No trains match. Try All day.</p>` : null}
        ${shown.length > limit ? html`<button class="pagebtn" onClick=${() => setLimit(limit + PAGE)}>Show more trains</button>` : null}
        <div class="actions">
          <p class="block-note">Can't see your train?</p>
          ${byHand}
        </div>
        <${DataCredit}/>` : null}
    </div>`;
}
